import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

/** Pedido visto como parada de una ruta (solo para el personal). */
export interface ParadaRuta {
  idPedido: number;
  ordenParada: number | null;
  estado: string;
  fecha: string;
  total: number;
  metodoPago: string;
  direccionEnvio: string;
  distrito: string;
  latitud: number | null;
  longitud: number | null;
  entregadoEn: string | null;
  cliente: string;
  /** Envío urgente pagado (S/ 10): prioridad en la ruta. */
  envioUrgente?: boolean;
  /** UTC: pedido hecho fuera de horario, se atiende desde esta hora (null = de inmediato). */
  disponibleDesde?: string | null;
}

export type EstadoRuta = 'PLANIFICADA' | 'EN_CURSO' | 'FINALIZADA' | 'CANCELADA';

/** Tramo en el que va el motorizado: de la última parada cerrada (o la botica) a la siguiente. */
export interface MotorizadoRuta {
  desdeIdPedido: number | null;
  haciaIdPedido: number;
  /** 0..1 del tramo actual al momento de la consulta. */
  progresoTramo: number;
  etaMinutos: number | null;
  tramoSegundos: number;
}

export interface RutaDespacho {
  idRuta: number;
  estado: EstadoRuta;
  creadaEn: string;
  iniciadaEn: string | null;
  finalizadaEn: string | null;
  distanciaM: number | null;
  duracionS: number | null;
  origen: { lat: number; lng: number };
  paradas: ParadaRuta[];
  entregadas: number;
  /** Posición estimada del motorizado (solo con la ruta en curso). */
  motorizado?: MotorizadoRuta | null;
  /** UTC: con paradas programadas, la ruta no puede salir antes de esta hora. */
  saleDesde?: string | null;
}

export type AccionParada = 'entregar' | 'suspender' | 'cancelar';

/** Paradas intermedias que acepta un enlace de Google Maps (más el destino). */
export const MAX_WAYPOINTS_GOOGLE = 9;

/** true si la parada ya se cerró (entregada, suspendida o cancelada). */
export function paradaCerrada(estado: string | null | undefined): boolean {
  const e = (estado || '').toUpperCase();
  return ['COMPLETAD', 'ENTREGAD', 'CANCELAD', 'SUSPENDID', 'RECHAZAD'].some(k => e.includes(k));
}

/**
 * Enlace de navegación de Google Maps para la ruta. Si `soloPendientes`, el
 * recorrido empieza en la botica y solo incluye las paradas aún abiertas.
 */
export function urlGoogleMaps(ruta: RutaDespacho, soloPendientes = true): string | null {
  const paradas = ruta.paradas.filter(p =>
    p.latitud != null && p.longitud != null && (!soloPendientes || !paradaCerrada(p.estado)));
  if (paradas.length === 0) return null;
  const coord = (lat: number, lng: number) => `${lat},${lng}`;
  const destino = paradas[paradas.length - 1];
  const intermedias = paradas.slice(0, -1).slice(0, MAX_WAYPOINTS_GOOGLE);
  const params = new URLSearchParams({
    api: '1',
    origin: coord(ruta.origen.lat, ruta.origen.lng),
    destination: coord(destino.latitud!, destino.longitud!),
    travelmode: 'driving',
  });
  if (intermedias.length) {
    params.set('waypoints', intermedias.map(p => coord(p.latitud!, p.longitud!)).join('|'));
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Rutas multi-parada del motorizado (solo el asistente; token adminToken). */
@Injectable({ providedIn: 'root' })
export class RutasService {
  private readonly apiUrl = `${environment.apiUrl}/api/rutas`;

  constructor(private http: HttpClient) {}

  private headers(): HttpHeaders {
    const token = typeof window !== 'undefined' ? localStorage.getItem('adminToken') : null;
    return new HttpHeaders({ Authorization: `Bearer ${token ?? ''}` });
  }

  despachables(): Observable<ParadaRuta[]> {
    return this.http.get<ParadaRuta[]>(`${this.apiUrl}/despachables`, { headers: this.headers() });
  }

  activas(): Observable<RutaDespacho[]> {
    return this.http.get<RutaDespacho[]>(this.apiUrl, { headers: this.headers() });
  }

  detalle(idRuta: number): Observable<RutaDespacho> {
    return this.http.get<RutaDespacho>(`${this.apiUrl}/${idRuta}`, { headers: this.headers() });
  }

  crear(pedidoIds: number[]): Observable<RutaDespacho> {
    return this.http.post<RutaDespacho>(this.apiUrl, { pedidoIds }, { headers: this.headers() });
  }

  reordenar(idRuta: number, pedidoIds: number[]): Observable<RutaDespacho> {
    return this.http.put<RutaDespacho>(`${this.apiUrl}/${idRuta}/orden`, { pedidoIds }, { headers: this.headers() });
  }

  optimizar(idRuta: number): Observable<RutaDespacho> {
    return this.http.post<RutaDespacho>(`${this.apiUrl}/${idRuta}/optimizar`, {}, { headers: this.headers() });
  }

  iniciar(idRuta: number): Observable<RutaDespacho> {
    return this.http.post<RutaDespacho>(`${this.apiUrl}/${idRuta}/iniciar`, {}, { headers: this.headers() });
  }

  cerrarParada(idRuta: number, idPedido: number, accion: AccionParada): Observable<RutaDespacho> {
    return this.http.put<RutaDespacho>(`${this.apiUrl}/${idRuta}/paradas/${idPedido}/${accion}`, {},
      { headers: this.headers() });
  }

  eliminar(idRuta: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.apiUrl}/${idRuta}`, { headers: this.headers() });
  }
}
