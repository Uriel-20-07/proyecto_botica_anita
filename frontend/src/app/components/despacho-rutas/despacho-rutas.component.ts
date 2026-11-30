import { Component, HostListener, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { RutaMapaComponent } from '../ruta-mapa/ruta-mapa.component';
import {
  AccionParada,
  ParadaRuta,
  RutaDespacho,
  RutasService,
  paradaCerrada,
  urlGoogleMaps,
} from '../../services/rutas.service';
import { fechaComoDate, msDesdeFecha } from '../../services/fecha-util';
import { horaLima } from '../../services/horario.service';

/** Máximo de paradas por ruta (igual que el backend). */
const MAX_PARADAS = 10;

/**
 * Despacho por rutas multi-parada: selección de pedidos por despachar,
 * creación de la ruta optimizada y hoja de ruta (mapa + paradas).
 * Lo usan la pestaña Ventas del admin y el panel del asistente.
 */
@Component({
  selector: 'app-despacho-rutas',
  standalone: true,
  imports: [DecimalPipe, RutaMapaComponent],
  templateUrl: './despacho-rutas.component.html',
  styleUrl: './despacho-rutas.component.css',
})
export class DespachoRutasComponent implements OnInit, OnDestroy {
  /** Texto de ayuda distinto para admin y asistente. */

  readonly despachables = signal<ParadaRuta[]>([]);
  readonly rutas = signal<RutaDespacho[]>([]);
  readonly seleccion = signal<Set<number>>(new Set());
  readonly cargando = signal(false);
  readonly procesando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  /** Ruta abierta en la hoja de ruta (modal). */
  readonly rutaAbierta = signal<RutaDespacho | null>(null);
  readonly confirmando = signal<{ idPedido: number; accion: AccionParada } | null>(null);
  readonly confirmandoDeshacer = signal(false);

  readonly maxParadas = MAX_PARADAS;
  readonly cantidadSeleccion = computed(() => this.seleccion().size);
  readonly todosSeleccionados = computed(() =>
    this.despachables().length > 0 && this.seleccion().size === Math.min(this.despachables().length, MAX_PARADAS));
  readonly linkGoogle = computed(() => {
    const r = this.rutaAbierta();
    return r ? urlGoogleMaps(r, true) : null;
  });

  private refresco?: ReturnType<typeof setInterval>;
  private avisoTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly rutasService: RutasService) {}

  ngOnInit(): void {
    this.cargar();
    // Mantiene al día los pedidos nuevos y el avance de las rutas.
    this.refresco = setInterval(() => {
      if (!this.procesando()) this.cargar(true);
    }, 30000);
  }

  ngOnDestroy(): void {
    if (this.refresco) clearInterval(this.refresco);
    if (this.avisoTimer) clearTimeout(this.avisoTimer);
    this.bloquearScroll(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.rutaAbierta()) this.cerrarHoja();
  }

  // ─── Carga ──────────────────────────────────────────────────────────

  cargar(silencioso = false): void {
    if (!silencioso) this.cargando.set(true);
    this.rutasService.despachables().subscribe({
      next: lista => {
        this.despachables.set(lista);
        // Quita de la selección los pedidos que ya no están disponibles.
        const ids = new Set(lista.map(p => p.idPedido));
        const sel = new Set([...this.seleccion()].filter(id => ids.has(id)));
        this.seleccion.set(sel);
        this.cargando.set(false);
      },
      error: err => {
        this.cargando.set(false);
        if (!silencioso) this.mostrarError(err);
      },
    });
    this.rutasService.activas().subscribe({
      next: rutas => {
        this.rutas.set(rutas);
        const abierta = this.rutaAbierta();
        if (abierta) {
          const actual = rutas.find(r => r.idRuta === abierta.idRuta);
          if (actual) this.rutaAbierta.set(actual);
        }
      },
      error: err => { if (!silencioso) this.mostrarError(err); },
    });
  }

  // ─── Selección y creación ───────────────────────────────────────────

  estaSeleccionado(id: number): boolean {
    return this.seleccion().has(id);
  }

  alternar(id: number): void {
    const sel = new Set(this.seleccion());
    if (sel.has(id)) {
      sel.delete(id);
    } else {
      if (sel.size >= MAX_PARADAS) {
        this.error.set(`Una ruta admite como máximo ${MAX_PARADAS} paradas.`);
        return;
      }
      sel.add(id);
    }
    this.error.set(null);
    this.seleccion.set(sel);
  }

  alternarTodos(): void {
    if (this.todosSeleccionados()) {
      this.seleccion.set(new Set());
    } else {
      this.seleccion.set(new Set(this.despachables().slice(0, MAX_PARADAS).map(p => p.idPedido)));
    }
  }

  crearRuta(): void {
    const ids = [...this.seleccion()];
    if (!ids.length) return;
    this.ejecutar(this.rutasService.crear(ids), ruta => {
      this.seleccion.set(new Set());
      this.mostrarAviso(`Ruta #${ruta.idRuta} creada con ${ruta.paradas.length} parada(s) en orden optimizado.`);
      this.abrirHoja(ruta);
      this.cargar(true);
    });
  }

  // ─── Hoja de ruta ───────────────────────────────────────────────────

  abrirHoja(ruta: RutaDespacho): void {
    this.confirmando.set(null);
    this.confirmandoDeshacer.set(false);
    this.rutaAbierta.set(ruta);
    this.bloquearScroll(true);
  }

  cerrarHoja(): void {
    this.rutaAbierta.set(null);
    this.confirmando.set(null);
    this.confirmandoDeshacer.set(false);
    this.bloquearScroll(false);
  }

  mover(indice: number, delta: -1 | 1): void {
    const ruta = this.rutaAbierta();
    if (!ruta || ruta.estado !== 'PLANIFICADA') return;
    const destino = indice + delta;
    if (destino < 0 || destino >= ruta.paradas.length) return;
    const paradas = [...ruta.paradas];
    [paradas[indice], paradas[destino]] = [paradas[destino], paradas[indice]];
    // Vista optimista mientras responde el servidor.
    this.rutaAbierta.set({ ...ruta, paradas: paradas.map((p, i) => ({ ...p, ordenParada: i + 1 })) });
    this.ejecutar(this.rutasService.reordenar(ruta.idRuta, paradas.map(p => p.idPedido)), r => this.actualizarRuta(r),
      () => this.rutaAbierta.set(ruta));
  }

  optimizar(): void {
    const ruta = this.rutaAbierta();
    if (!ruta) return;
    this.ejecutar(this.rutasService.optimizar(ruta.idRuta), r => {
      this.actualizarRuta(r);
      this.mostrarAviso('Orden optimizado desde la botica.');
    });
  }

  iniciar(): void {
    const ruta = this.rutaAbierta();
    if (!ruta) return;
    this.ejecutar(this.rutasService.iniciar(ruta.idRuta), r => {
      this.actualizarRuta(r);
      this.mostrarAviso('Ruta iniciada: los clientes ya ven a su motorizado en camino.');
    });
  }

  deshacer(): void {
    const ruta = this.rutaAbierta();
    if (!ruta) return;
    this.ejecutar(this.rutasService.eliminar(ruta.idRuta), () => {
      this.cerrarHoja();
      this.mostrarAviso(`Ruta #${ruta.idRuta} deshecha: sus pedidos vuelven a "Por despachar".`);
      this.cargar(true);
    });
  }

  pedirConfirmacion(idPedido: number, accion: AccionParada): void {
    this.confirmando.set({ idPedido, accion });
  }

  confirmarParada(): void {
    const ruta = this.rutaAbierta();
    const c = this.confirmando();
    if (!ruta || !c) return;
    this.ejecutar(this.rutasService.cerrarParada(ruta.idRuta, c.idPedido, c.accion), r => {
      this.confirmando.set(null);
      this.actualizarRuta(r);
      if (r.estado === 'FINALIZADA') this.mostrarAviso(`Ruta #${r.idRuta} completada.`);
    });
  }

  // ─── Ayudas para la vista ───────────────────────────────────────────

  cerrada(p: ParadaRuta): boolean {
    return paradaCerrada(p.estado);
  }

  /** Primera parada sin cerrar: hacia donde va el motorizado. */
  esActual(ruta: RutaDespacho, p: ParadaRuta): boolean {
    if (ruta.estado !== 'EN_CURSO') return false;
    return ruta.paradas.find(x => !paradaCerrada(x.estado))?.idPedido === p.idPedido;
  }

  estadoParada(p: ParadaRuta): string {
    const e = (p.estado || '').toUpperCase();
    if (e.includes('COMPLETAD') || e.includes('ENTREGAD')) return 'Entregado';
    if (e.includes('SUSPENDID')) return 'Suspendido';
    if (e.includes('CANCELAD')) return 'Cancelado';
    if (e.includes('EN_CAMINO')) return 'En camino';
    return 'Asignado';
  }

  claseParada(p: ParadaRuta): string {
    const e = (p.estado || '').toUpperCase();
    if (e.includes('COMPLETAD') || e.includes('ENTREGAD')) return 'ok';
    if (e.includes('SUSPENDID') || e.includes('CANCELAD')) return 'ko';
    if (e.includes('EN_CAMINO')) return 'camino';
    return 'pendiente';
  }

  estadoRuta(ruta: RutaDespacho): string {
    switch (ruta.estado) {
      case 'PLANIFICADA': return 'Planificada';
      case 'EN_CURSO': return 'En curso';
      case 'FINALIZADA': return 'Finalizada';
      default: return 'Cancelada';
    }
  }

  textoAccion(accion: AccionParada): string {
    return accion === 'entregar' ? 'entregado' : accion === 'suspender' ? 'suspendido (no había nadie)' : 'cancelado';
  }

  /** "7:30 a. m." si la fecha UTC todavía no llega (pedido programado / ruta que aún no puede salir). */
  desdeFuturo(fecha: string | null | undefined): string {
    return fecha && msDesdeFecha(fecha) > Date.now() ? horaLima(fecha) : '';
  }

  km(m: number | null): string {
    return m == null ? '—' : (m / 1000).toFixed(1) + ' km';
  }

  minutos(s: number | null): string {
    return s == null ? '—' : Math.max(1, Math.round(s / 60)) + ' min';
  }

  haceCuanto(fecha: string): string {
    const d = fechaComoDate(fecha);
    if (!d) return '';
    const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (min < 1) return 'recién';
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
  }

  sinUbicacion(p: ParadaRuta): boolean {
    return p.latitud == null || p.longitud == null;
  }

  // ─── Internos ───────────────────────────────────────────────────────

  private actualizarRuta(ruta: RutaDespacho): void {
    this.rutaAbierta.set(ruta);
    const activas = this.rutas();
    if (ruta.estado === 'FINALIZADA' || ruta.estado === 'CANCELADA') {
      this.rutas.set(activas.filter(r => r.idRuta !== ruta.idRuta));
    } else if (activas.some(r => r.idRuta === ruta.idRuta)) {
      this.rutas.set(activas.map(r => (r.idRuta === ruta.idRuta ? ruta : r)));
    } else {
      this.rutas.set([ruta, ...activas]);
    }
  }

  private ejecutar<T>(obs: Observable<T>, ok: (valor: T) => void, alFallar?: () => void): void {
    if (this.procesando()) return;
    this.procesando.set(true);
    this.error.set(null);
    obs.subscribe({
      next: valor => {
        this.procesando.set(false);
        ok(valor);
      },
      error: err => {
        this.procesando.set(false);
        alFallar?.();
        this.mostrarError(err);
        this.cargar(true);
      },
    });
  }

  private mostrarError(err: unknown): void {
    const http = err as HttpErrorResponse;
    if (http?.status === 401) {
      this.error.set('Tu sesión expiró. Vuelve a iniciar sesión en el panel.');
    } else {
      this.error.set(http?.error?.error || 'No se pudo completar la operación. Intenta de nuevo.');
    }
  }

  private mostrarAviso(texto: string): void {
    this.aviso.set(texto);
    if (this.avisoTimer) clearTimeout(this.avisoTimer);
    this.avisoTimer = setTimeout(() => this.aviso.set(null), 5000);
  }

  private bloquearScroll(bloquear: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.style.overflow = bloquear ? 'hidden' : '';
  }
}
