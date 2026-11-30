import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export type OpcionEntrega = 'RECOJO' | 'ENVIO' | 'URGENTE';
export type FranjaHorario = 'NORMAL' | 'NOCTURNA' | 'CERRADO';

/** Horario de atención en este momento, calculado por el backend en hora de Lima. */
export interface HorarioActual {
  franja: FranjaHorario;
  opciones: OpcionEntrega[];
  ahora: string;
  /** UTC: desde cuándo se atiende un recojo hecho ahora (null = de inmediato). */
  recojoDesde: string | null;
  /** UTC: desde cuándo se atiende un delivery hecho ahora (null = de inmediato). */
  deliveryDesde: string | null;
  mensaje: string | null;
  segundosHastaCambio: number;
}

@Injectable({ providedIn: 'root' })
export class HorarioService {
  private readonly apiUrl = `${environment.apiUrl}/api/horario`;

  constructor(private readonly http: HttpClient) {}

  actual(): Observable<HorarioActual> {
    return this.http.get<HorarioActual>(this.apiUrl);
  }
}

/** "7:30 a. m." a partir de una fecha UTC del backend (sin zona). */
export function horaLima(utc: string | null | undefined): string {
  if (!utc) return '';
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(utc) ? utc : utc + 'Z');
  return d.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Lima' });
}
