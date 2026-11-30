import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

/**
 * Progreso de la ruta multi-parada visto por el cliente. Solo trae números
 * (su parada, total, cuántas faltan antes): nunca datos de otros pedidos.
 */
export interface RutaCliente {
  estadoRuta: 'PLANIFICADA' | 'EN_CURSO' | 'FINALIZADA' | 'CANCELADA';
  totalParadas: number;
  paradaCliente: number;
  /** Parada hacia la que va el motorizado (la primera sin cerrar). */
  paradaActual: number;
  /** Entregas pendientes antes de la del cliente. */
  paradasAntes: number;
  /** true cuando el motorizado ya va hacia la dirección del cliente. */
  esSiguiente: boolean;
  etaMinutos: number | null;
  /** Avance (0 a 1) del tramo hacia el cliente cuando es la siguiente parada. */
  progresoTramo: number;
}

export interface TrackingResponseDTO {
  idPedido: number;
  estado: string;
  fecha?: string;
  direccionEnvio: string;
  distrito: string;
  esUrgente: boolean;
  /** UTC: pedido programado (hecho fuera de horario). */
  disponibleDesde?: string | null;
  /** Envío urgente pagado (S/ 10, prioridad en ruta). */
  envioUrgente?: boolean;
  latitudEntrega: number;
  longitudEntrega: number;
  repartidorId: number;
  latitudRepartidor: number;
  longitudRepartidor: number;
  ultimaActualizacionUbicacion: string;
  ruta?: RutaCliente | null;
}

@Injectable({
  providedIn: 'root'
})
export class TrackingService {
  private apiUrl = `${environment.apiUrl}/api/pedidos-tracking`;

  constructor(private http: HttpClient, private authService: AuthService) {}

  /** Solo el dueño del pedido puede consultarlo: se envía su token. */
  getTrackingInfo(idPedido: number): Observable<TrackingResponseDTO> {
    const token = this.authService.getToken();
    const headers = token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : undefined;
    return this.http.get<TrackingResponseDTO>(`${this.apiUrl}/${idPedido}/tracking`, { headers });
  }
}
