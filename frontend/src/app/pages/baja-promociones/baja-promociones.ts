import { Component, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ComboService } from '../../services/combo.service';

/**
 * "Dejar de recibir promociones": página a la que lleva el enlace de los correos de combos.
 * El enlace trae el id del cliente (u) y una firma (f) que valida el backend.
 * Los correos de pedidos y de la cuenta se siguen enviando.
 */
@Component({
  selector: 'app-baja-promociones',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="baja">
      <div class="baja-card">
        @switch (estado()) {
          @case ('cargando') {
            <div class="icono">⏳</div>
            <h1>Procesando tu solicitud…</h1>
          }
          @case ('listo') {
            <div class="icono">✅</div>
            <h1>Listo, ya no recibirás promociones</h1>
            <p>No te enviaremos más correos de combos ni campañas. Los correos de tus pedidos y de tu cuenta
              seguirán llegando con normalidad.</p>
          }
          @default {
            <div class="icono">⚠️</div>
            <h1>No pudimos procesar el enlace</h1>
            <p>{{ error() }} Si quieres dejar de recibir promociones, escríbenos y lo hacemos por ti.</p>
          }
        }
        <a routerLink="/" class="btn">Volver a la tienda</a>
      </div>
    </section>
  `,
  styles: [`
    .baja { min-height: 60vh; display: flex; align-items: center; justify-content: center; padding: 40px 16px; }
    .baja-card { max-width: 480px; width: 100%; text-align: center; background: #fff; border: 1px solid #e2e8f0;
      border-radius: 18px; padding: 32px 24px; box-shadow: 0 10px 30px rgba(15, 23, 42, .06); }
    .icono { font-size: 42px; margin-bottom: 8px; }
    h1 { font-size: 1.3rem; color: #0b2350; margin: 0 0 10px; }
    p { color: #475569; line-height: 1.5; margin: 0 0 20px; }
    .btn { display: inline-block; background: #1a2e4a; color: #fff; text-decoration: none; font-weight: 700;
      padding: 10px 20px; border-radius: 10px; }
  `],
})
export class BajaPromocionesComponent implements OnInit {
  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly error = signal('El enlace no es válido.');

  constructor(private readonly route: ActivatedRoute, private readonly comboService: ComboService) {}

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const u = Number(params.get('u'));
    const f = params.get('f') ?? '';
    if (!u || !f) {
      this.estado.set('error');
      return;
    }
    this.comboService.darDeBaja(u, f).subscribe({
      next: () => this.estado.set('listo'),
      error: (err) => {
        this.error.set(err?.error?.error || 'El enlace no es válido.');
        this.estado.set('error');
      },
    });
  }
}
