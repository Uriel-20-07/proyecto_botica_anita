import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  effect,
  input,
  signal,
} from '@angular/core';
import { GoogleMapsLoaderService } from '../../services/google-maps-loader.service';
import { MapaRutaService } from '../../services/mapa-ruta.service';
import { RutaDespacho, paradaCerrada } from '../../services/rutas.service';
import { SVG_MOTO } from '../tracking/moto-svg';

/**
 * Mapa de una ruta multi-parada: la botica (B), un marcador numerado por
 * parada (1, 2, 3...) y el recorrido completo por calles. Las paradas
 * cerradas se pintan en gris (o verde si se entregaron). Con la ruta en
 * curso se muestra el motorizado avanzando por el tramo actual (posición
 * estimada por tiempo, igual que en el seguimiento del cliente).
 */
@Component({
  selector: 'app-ruta-mapa',
  standalone: true,
  template: `
    <div class="ruta-mapa-wrap">
      <div #mapa class="ruta-mapa"></div>
      @if (cargando()) {
        <div class="ruta-mapa-overlay"><span class="spinner"></span> Cargando mapa…</div>
      }
      @if (error()) {
        <div class="ruta-mapa-overlay error"><i class="bi bi-map"></i> {{ error() }}</div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .ruta-mapa-wrap { position: relative; width: 100%; height: 100%; min-height: 260px;
      border-radius: 14px; overflow: hidden; background: #eef2f7; }
    .ruta-mapa { position: absolute; inset: 0; }
    .ruta-mapa-overlay { position: absolute; inset: 0; display: flex; align-items: center;
      justify-content: center; gap: 8px; color: #475569; font-weight: 600; font-size: 14px;
      background: rgba(238, 242, 247, .85); }
    .ruta-mapa-overlay.error { color: #b91c1c; }
    .spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #cbd5e1;
      border-top-color: #1f6feb; animation: giro .8s linear infinite; }
    @keyframes giro { to { transform: rotate(360deg); } }
  `],
})
export class RutaMapaComponent implements AfterViewInit, OnDestroy {
  readonly ruta = input.required<RutaDespacho>();

  @ViewChild('mapa', { static: true }) private mapaEl!: ElementRef<HTMLDivElement>;

  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  private map?: google.maps.Map;
  private CtorMarker?: typeof google.maps.marker.AdvancedMarkerElement;
  private CtorPolyline?: typeof google.maps.Polyline;
  private CtorBounds?: typeof google.maps.LatLngBounds;
  private marcadores: google.maps.marker.AdvancedMarkerElement[] = [];
  private lineas: google.maps.Polyline[] = [];
  private listo = false;
  private destruido = false;
  /** Evita que un dibujo lento pise a uno más reciente. */
  private version = 0;
  /** Firma de la última ruta encuadrada, para no mover la cámara en cada refresco. */
  private firmaEncuadre = '';

  // Motorizado
  private motoMarker?: google.maps.marker.AdvancedMarkerElement;
  private motoEl?: HTMLElement;
  private lineaRecorrida?: google.maps.Polyline;
  private tramoMoto: Array<{ lat: number; lng: number }> = [];
  private acumulado: number[] = [];
  private motoBase = { progreso: 0, tramoS: 1, recibido: 0 };
  private tickMoto?: ReturnType<typeof setInterval>;

  constructor(
    private readonly loader: GoogleMapsLoaderService,
    private readonly mapaRuta: MapaRutaService,
  ) {
    effect(() => {
      const ruta = this.ruta();
      if (this.listo) void this.dibujar(ruta);
    });
  }

  async ngAfterViewInit(): Promise<void> {
    try {
      await this.loader.cargar();
      const [mapsLib, markerLib, coreLib] = await Promise.all([
        this.loader.importLibrary('maps'),
        this.loader.importLibrary('marker'),
        this.loader.importLibrary('core'),
      ]);
      if (this.destruido) return;
      this.CtorMarker = markerLib.AdvancedMarkerElement;
      this.CtorPolyline = mapsLib.Polyline;
      this.CtorBounds = coreLib.LatLngBounds;
      const origen = this.ruta().origen;
      this.map = new mapsLib.Map(this.mapaEl.nativeElement, {
        center: origen,
        zoom: 14,
        mapId: 'DEMO_MAP_ID',
        disableDefaultUI: true,
        zoomControl: true,
        clickableIcons: false,
        gestureHandling: 'cooperative',
        backgroundColor: '#eef2f7',
      });
      this.listo = true;
      this.cargando.set(false);
      await this.dibujar(this.ruta());
    } catch (e) {
      console.error('No se pudo cargar el mapa de la ruta', e);
      this.cargando.set(false);
      this.error.set('No se pudo cargar el mapa.');
    }
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.limpiar();
  }

  private quitarMoto(): void {
    if (this.tickMoto) clearInterval(this.tickMoto);
    this.tickMoto = undefined;
    if (this.motoMarker) this.motoMarker.map = null;
    this.lineaRecorrida?.setMap(null);
    this.motoMarker = undefined;
    this.motoEl = undefined;
    this.lineaRecorrida = undefined;
    this.tramoMoto = [];
    this.acumulado = [];
  }

  private limpiar(): void {
    this.marcadores.forEach(m => (m.map = null));
    this.lineas.forEach(l => l.setMap(null));
    this.marcadores = [];
    this.lineas = [];
    this.quitarMoto();
  }

  private async dibujar(ruta: RutaDespacho): Promise<void> {
    if (!this.map || !this.CtorMarker || !this.CtorPolyline || !this.CtorBounds) return;
    const version = ++this.version;
    const paradas = ruta.paradas.filter(p => p.latitud != null && p.longitud != null);

    // Tramos por calles (con caché y respaldo en línea recta en MapaRutaService).
    const puntos: Array<{ lat: number; lng: number; cerrada: boolean }> = [
      { lat: ruta.origen.lat, lng: ruta.origen.lng, cerrada: true },
      ...paradas.map(p => ({ lat: Number(p.latitud), lng: Number(p.longitud), cerrada: paradaCerrada(p.estado) })),
    ];
    const tramos: Array<{ coords: Array<[number, number]>; hecho: boolean }> = [];
    for (let i = 1; i < puntos.length; i++) {
      const a = puntos[i - 1];
      const b = puntos[i];
      const info = await this.mapaRuta.obtenerRutaPorCalles(a.lng, a.lat, b.lng, b.lat);
      tramos.push({ coords: info.coords, hecho: b.cerrada });
    }

    // Tramo del motorizado: de la última parada cerrada (o la botica) a la siguiente.
    const moto = ruta.motorizado;
    let tramoMoto: Array<[number, number]> = [];
    if (moto) {
      const desde = moto.desdeIdPedido == null ? null : paradas.find(p => p.idPedido === moto.desdeIdPedido);
      const hacia = paradas.find(p => p.idPedido === moto.haciaIdPedido);
      if (hacia) {
        const o = desde ? { lat: Number(desde.latitud), lng: Number(desde.longitud) } : ruta.origen;
        const info = await this.mapaRuta.obtenerRutaPorCalles(o.lng, o.lat, Number(hacia.longitud), Number(hacia.latitud));
        tramoMoto = info.coords;
      }
    }
    if (version !== this.version || this.destruido) return;

    this.limpiar();
    const bounds = new this.CtorBounds();

    for (const tramo of tramos) {
      const path = tramo.coords.map(([lat, lng]) => ({ lat, lng }));
      path.forEach(p => bounds.extend(p));
      this.lineas.push(new this.CtorPolyline({
        map: this.map,
        path,
        strokeColor: tramo.hecho ? '#94a3b8' : '#1f6feb',
        strokeOpacity: tramo.hecho ? 0.7 : 0.9,
        strokeWeight: 5,
      }));
    }

    this.marcadores.push(new this.CtorMarker({
      map: this.map,
      position: ruta.origen,
      title: 'Botica Anita (salida)',
      content: this.pin('B', '#0b2350', true),
      zIndex: 1,
    }));
    bounds.extend(ruta.origen);

    paradas.forEach((p, i) => {
      const estado = (p.estado || '').toUpperCase();
      const color = estado.includes('COMPLETAD') || estado.includes('ENTREGAD')
        ? '#16a34a'
        : paradaCerrada(estado) ? '#94a3b8' : '#f97316';
      const pos = { lat: Number(p.latitud), lng: Number(p.longitud) };
      bounds.extend(pos);
      this.marcadores.push(new this.CtorMarker!({
        map: this.map,
        position: pos,
        title: `Parada ${p.ordenParada ?? i + 1}: ${p.direccionEnvio || ''}`,
        content: this.pin(String(p.ordenParada ?? i + 1), color, false),
        zIndex: 10 + i,
      }));
    });

    if (moto && tramoMoto.length >= 2) {
      this.ponerMoto(tramoMoto, moto.progresoTramo, moto.tramoSegundos);
    }

    const firma = `${ruta.idRuta}|${paradas.map(p => p.idPedido).join(',')}`;
    if (firma !== this.firmaEncuadre) {
      this.firmaEncuadre = firma;
      this.map.fitBounds(bounds, 48);
    }
  }

  /** Coloca la moto en el tramo y la hace avanzar cada segundo hasta el próximo refresco. */
  private ponerMoto(coords: Array<[number, number]>, progreso: number, tramoS: number): void {
    if (!this.map || !this.CtorMarker || !this.CtorPolyline) return;
    this.tramoMoto = coords.map(([lat, lng]) => ({ lat, lng }));
    this.acumulado = [0];
    for (let i = 1; i < this.tramoMoto.length; i++) {
      this.acumulado.push(this.acumulado[i - 1] + this.metros(this.tramoMoto[i - 1], this.tramoMoto[i]));
    }
    this.motoBase = { progreso: Math.max(0, Math.min(1, progreso || 0)), tramoS: Math.max(1, tramoS || 1), recibido: Date.now() };

    this.lineaRecorrida = new this.CtorPolyline({
      map: this.map,
      path: [],
      strokeColor: '#94a3b8',
      strokeOpacity: 0.95,
      strokeWeight: 6,
      zIndex: 5,
    });
    // El marcador se ancla abajo al centro: lo bajamos media altura para que
    // el centro de la moto quede sobre la calle.
    const cont = document.createElement('div');
    cont.style.cssText = 'width:42px;height:42px;transform:translateY(50%)';
    const el = document.createElement('div');
    el.innerHTML = SVG_MOTO;
    el.style.cssText = 'width:42px;height:42px;transition:transform .6s ease;filter:drop-shadow(0 3px 6px rgba(15,23,42,.35))';
    cont.appendChild(el);
    this.motoEl = el;
    this.motoMarker = new this.CtorMarker({
      map: this.map,
      position: this.tramoMoto[0],
      title: 'Motorizado (posición estimada)',
      content: cont,
      zIndex: 100,
    });
    this.moverMoto();
    this.tickMoto = setInterval(() => this.moverMoto(), 1000);
  }

  private moverMoto(): void {
    if (!this.motoMarker || this.tramoMoto.length < 2) return;
    const { progreso, tramoS, recibido } = this.motoBase;
    const frac = Math.min(1, progreso + (Date.now() - recibido) / 1000 / tramoS);
    const total = this.acumulado[this.acumulado.length - 1];
    const objetivo = frac * total;
    let i = 1;
    while (i < this.acumulado.length - 1 && this.acumulado[i] < objetivo) i++;
    const a = this.tramoMoto[i - 1];
    const b = this.tramoMoto[i];
    const largo = this.acumulado[i] - this.acumulado[i - 1];
    const t = largo > 0 ? Math.min(1, Math.max(0, (objetivo - this.acumulado[i - 1]) / largo)) : 1;
    const pos = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
    this.motoMarker.position = pos;
    this.lineaRecorrida?.setPath([...this.tramoMoto.slice(0, i), pos]);
    if (this.motoEl) this.motoEl.style.transform = `rotate(${this.rumbo(a, b)}deg)`;
  }

  private metros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const r = (d: number) => (d * Math.PI) / 180;
    const x = r(b.lng - a.lng) * Math.cos(r((a.lat + b.lat) / 2));
    const y = r(b.lat - a.lat);
    return Math.sqrt(x * x + y * y) * 6371000;
  }

  private rumbo(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const r = (d: number) => (d * Math.PI) / 180;
    const y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
    const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  private pin(texto: string, color: string, tienda: boolean): HTMLElement {
    const el = document.createElement('div');
    el.textContent = texto;
    el.style.cssText = [
      `background:${color}`,
      'color:#fff',
      'font:800 13px/1 system-ui,sans-serif',
      `width:${tienda ? 34 : 30}px`,
      `height:${tienda ? 34 : 30}px`,
      `border-radius:${tienda ? '10px' : '50%'}`,
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'border:3px solid #fff',
      'box-shadow:0 3px 10px rgba(15,23,42,.35)',
    ].join(';');
    return el;
  }
}
