import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class ComboService {
  private readonly combosUrl = `${environment.apiUrl}/api/combos`;

  constructor(private readonly http: HttpClient) { }

  private getAdminHeaders(): HttpHeaders {
    const token = (typeof window !== 'undefined') ? localStorage.getItem('adminToken') : null;
    return new HttpHeaders({ Authorization: `Bearer ${token ?? ''}` });
  }

  /** Obtiene todos los combos activos (público) */
  obtenerCombosActivos(): Observable<any[]> {
    return this.http.get<any[]>(`${this.combosUrl}/activos`);
  }

  /** Cuántos clientes recibirían el aviso por correo (activos y sin baja de promociones). */
  destinatarios(): Observable<{ total: number }> {
    return this.http.get<{ total: number }>(`${this.combosUrl}/destinatarios`, { headers: this.getAdminHeaders() });
  }

  /** Activa un combo (requiere token admin). Con `notificar`, avisa por correo a los clientes. */
  activarCombo(
    productoPrincipalId: number,
    productoAsociadoId: number,
    descuento: number,
    descripcion: string,
    notificar = true
  ): Observable<{ idCombo: number; aplica: boolean; correosEnviados: number; mensaje: string }> {
    return this.http.post<{ idCombo: number; aplica: boolean; correosEnviados: number; mensaje: string }>(
      this.combosUrl,
      { productoPrincipalId, productoAsociadoId, descuento, descripcion, notificar },
      { headers: this.getAdminHeaders() }
    );
  }

  /** El cliente se da de baja de los correos de promociones (enlace firmado del correo). */
  darDeBaja(u: number, f: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.combosUrl}/baja-promociones`, { u, f });
  }

  /** Desactiva un combo (requiere token admin) */
  desactivarCombo(
    productoPrincipalId: number,
    productoAsociadoId: number
  ): Observable<any> {
    return this.http.delete(
      `${this.combosUrl}/${productoPrincipalId}/${productoAsociadoId}`,
      { headers: this.getAdminHeaders() }
    );
  }
}
