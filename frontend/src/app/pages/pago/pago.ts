import { Component, OnInit, OnDestroy, AfterViewChecked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Subscription, firstValueFrom } from 'rxjs';

// Servicios de tu proyecto
import { CartService, CartItem } from '../../services/cart.service';
import { PagoService } from '../../services/pago.service';
import { PedidoService } from '../../services/pedido.service';
import { AuthService } from '../../services/auth.service';
import { RecetasService, RecetaMedica } from '../../services/recetas.service';
import { PromocionService, PromoAplicada, Promocion } from '../../services/promocion.service';
import { MapaRutaService, RADIO_COBERTURA_KM, BOTICA_ANITA } from '../../services/mapa-ruta.service';
import { HorarioService, HorarioActual, OpcionEntrega, horaLima } from '../../services/horario.service';
import { MapaEntregaComponent, UbicacionEntrega } from '../../components/mapa-entrega/mapa-entrega.component';
import { environment } from '../../../environments/environment';

// Stripe Elements para el diseño profesional
import { loadStripe, Stripe, StripeCardNumberElement, StripeCardExpiryElement, StripeCardCvcElement } from '@stripe/stripe-js';

const EMAILJS_SERVICE_ID  = 'service_rcioayq';
const EMAILJS_TEMPLATE_ID = 'template_stu3jvw';
const EMAILJS_PUBLIC_KEY  = 'HDwamrH2SgIFGUpNw';

@Component({
  selector: 'app-pago',
  standalone: true,
  imports: [CommonModule, RouterLink, FormsModule, MapaEntregaComponent],
  templateUrl: './pago.html',
  styleUrl: './pago.css'
})
export class PagoComponent implements OnInit, OnDestroy, AfterViewChecked {

  metodoSeleccionado: 'TARJETA' | 'YAPE' | 'PLIN' | 'SIP' = 'TARJETA';

  /** Suscripción al carrito para mantener los totales al día si una reserva vence. */
  private cartSub?: Subscription;

  /** Suscripción a las reglas de promociones por conjunto. */
  private promosSub?: Subscription;

  /** Temporizador de la pantalla de éxito antes de redirigir. */
  private redireccionTimer?: ReturnType<typeof setTimeout>;

  // Flag para mostrar/ocultar todo el flujo de recetas (ver environment.mostrarRecetas)
  readonly mostrarRecetas = environment.mostrarRecetas ?? false;

  // Variables Receta Checkout
  requiereReceta: boolean = false;
  recetaSubidaId: number | null = null;
  recetaSubidaExito: boolean = false;
  subiendoReceta: boolean = false;
  
  recetaForm = {
    medicoId: '',
    fechaEmision: new Date().toISOString().split('T')[0],
  };
  recetaFile: File | null = null;
  recetaFileName: string = '';
  recetaMensajeError: string = '';
  recetaMensajeExito: string = '';
  subtotal: number = 0;
  descuento: number = 0;
  total: number = 0;
  costoEnvio: number = 0;
  productosCarrito: { producto: any; cantidad: number }[] = [];
  /** Suma de los precios REGULARES de las filas (sin ofertas ni promociones). */
  subtotalOriginal: number = 0;
  /** Ahorro de las ofertas de catálogo (ya aplicado en el precio de cada línea). */
  ahorroOferta: number = 0;
  /** Promociones por conjunto/regla vigentes (3x2, combos...) según el contenido del carrito. */
  promosAplicadas: PromoAplicada[] = [];
  /** Reglas completas de esas promociones (títulos e integrantes), para etiquetar cada fila. */
  private reglasPromo: Promocion[] = [];
  /** Descuento de promociones repartido por línea: clave de línea → monto. */
  private descuentoPorLinea = new Map<string, number>();
  /** Descuento total de las promociones por conjunto. */
  descuentoPromos: number = 0;
  /** ahorroOferta + promociones + cupón: lo que el cliente ahorra en total. */
  ahorroTotal: number = 0;
  subtotalBase: number = 0;
  igv: number = 0;
  /** Aviso cuando el cupón no alcanza a aplicarse (solo sirve para productos sin oferta). */
  avisoCupon: string = '';

  codigoCupon: string = '';
  cuponAplicado: boolean = false;
  codigoAplicado: string = '';
  porcentajeCupon: number = 0;

  mensajeError: string = '';
  mensajeExito: string = '';
  enviandoCodigo: boolean = false;
  pagoExitoso: boolean = false;
  folioGenerado: string = '';
  direccionFinal: string = '';

  // --- Ubicación de entrega (Google Maps) ---
  coordsSeleccionadas: [number, number] | null = null;

  /** Opción de entrega elegida: recojo (gratis), envío (S/ 5) o envío urgente (S/ 10). */
  get opcionEntrega(): 'recojo' | 'envio' | 'urgente' {
    if (!this.formPago.esUrgente) return 'recojo';
    return this.formPago.envioUrgente ? 'urgente' : 'envio';
  }

  elegirEntrega(opcion: 'recojo' | 'envio' | 'urgente'): void {
    if (!this.opcionDisponible(opcion)) return;
    const eraDelivery = !!this.formPago.esUrgente;
    this.formPago.esUrgente = opcion !== 'recojo';
    this.formPago.envioUrgente = opcion === 'urgente';
    // Entre "Envío" y "Envío urgente" se conserva la dirección; solo cambia el costo.
    if (eraDelivery !== this.formPago.esUrgente) {
      this.onTipoEnvioChange();
    } else {
      this.calcularTotales();
    }
  }

  /** Tipo de entrega inferido de la opción seleccionada. */
  get tipoEntrega(): 'delivery' | 'recojo' {
    return this.formPago.esUrgente ? 'delivery' : 'recojo';
  }

  // --- PLIN ---
  plinInfo: { numero: string; titular: string } | null = null;
  plinQrDisponible: boolean = true;
  plinCopiado: boolean = false;
  montoCopiado: boolean = false;
  pagoPendienteVerificacion: boolean = false;

  // --- SIP (antes Ágora) ---
  sipInfo: { numero: string; titular: string } | null = null;
  sipQrDisponible: boolean = true;
  sipCopiado: boolean = false;

  yapePaso: 1 | 2 = 1;
  /** Yape se puede pagar con código de aprobación (celular + código) o escaneando el QR. */
  yapeModo: 'CODIGO' | 'QR' = 'CODIGO';
  yapeQrDisponible: boolean = true;
  codigoYapeGenerado: string = '';
  correoDestino: string = '';

  readonly distritosLima: string[] = [
    'Miraflores', 'San Isidro', 'Santiago de Surco', 'La Molina',
    'San Borja', 'Jesús María', 'Lince', 'Pueblo Libre',
    'Magdalena del Mar', 'San Miguel', 'Barranco', 'Chorrillos',
    'Surquillo', 'Los Olivos', 'San Martín de Porres', 'Comas',
    'Independencia', 'San Juan de Lurigancho', 'Santa Anita', 'Ate',
  ];

  readonly puntosRecojoPorDistrito: { [key: string]: { nombre: string; direccion: string; referencia: string }[] } = {
    'Miraflores': [
      { nombre: 'Bodega Larco', direccion: 'Av. Larco 880', referencia: 'Frente al óvalo de Miraflores' },
      { nombre: 'Minimarket Kennedy', direccion: 'Av. Diagonal 360', referencia: 'Al lado del parque Kennedy' },
      { nombre: 'Tienda Berlín', direccion: 'Calle Berlín 320', referencia: 'Cerca al malecón' },
    ],
    'San Isidro': [
      { nombre: 'Bodega El Olivar', direccion: 'Calle Los Libertadores 240', referencia: 'Frente al bosque El Olivar' },
      { nombre: 'Minimarket Camino Real', direccion: 'Av. Camino Real 390', referencia: 'Dentro del centro comercial' },
      { nombre: 'Tienda Corpac', direccion: 'Av. Guardia Civil 820', referencia: 'Cerca a la zona empresarial' },
    ],
    'Santiago de Surco': [
      { nombre: 'Bodega Surco Viejo', direccion: 'Av. Ayacucho 640', referencia: 'Frente a la plaza de Surco' },
      { nombre: 'Minimarket El Polo', direccion: 'Av. El Polo 520', referencia: 'Cerca a la universidad' },
      { nombre: 'Tienda Los Precursores', direccion: 'Av. Los Precursores 1050', referencia: 'Al lado del Jockey Plaza' },
    ],
    'La Molina': [
      { nombre: 'Bodega La Molina Centro', direccion: 'Av. La Molina 1165', referencia: 'Frente a la municipalidad' },
      { nombre: 'Minimarket Rinconada', direccion: 'Av. La Rinconada 980', referencia: 'Cerca a la universidad agraria' },
      { nombre: 'Tienda Santa Patricia', direccion: 'Av. Santa Patricia 410', referencia: 'Frente al parque' },
    ],
    'San Borja': [
      { nombre: 'Bodega San Borja Sur', direccion: 'Av. San Borja Sur 890', referencia: 'Frente a la rambla' },
      { nombre: 'Minimarket La Cultura', direccion: 'Av. De la Cultura 400', referencia: 'Cerca a los ministerios' },
      { nombre: 'Tienda Las Artes', direccion: 'Av. Las Artes 560', referencia: 'Al lado del teatro' },
    ],
    'Jesús María': [
      { nombre: 'Bodega Jesús María', direccion: 'Av. Brasil 2450', referencia: 'Frente al mercado San José' },
      { nombre: 'Minimarket Real Plaza', direccion: 'Av. Garcilaso 2300', referencia: 'Dentro del centro comercial' },
      { nombre: 'Tienda Arnaldo Márquez', direccion: 'Av. Arnaldo Márquez 1750', referencia: 'Cerca a la municipalidad' },
    ],
    'Lince': [
      { nombre: 'Bodega Lince Centro', direccion: 'Av. Petit Thouars 2200', referencia: 'Frente al parque Castilla' },
      { nombre: 'Minimarket Risso', direccion: 'Jr. Risso 360', referencia: 'Dentro de la galería' },
      { nombre: 'Tienda Canevaro', direccion: 'Av. Canevaro 900', referencia: 'Cerca al hospital' },
    ],
    'Pueblo Libre': [
      { nombre: 'Bodega Bolívar', direccion: 'Av. Bolívar 1200', referencia: 'Frente a la municipalidad' },
      { nombre: 'Minimarket Sucre', direccion: 'Av. Sucre 1080', referencia: 'Cerca a la cruz del viajero' },
      { nombre: 'Tienda La Mar', direccion: 'Av. La Mar 2275', referencia: 'Al lado del mercado' },
    ],
    'Magdalena del Mar': [
      { nombre: 'Bodega Magdalena', direccion: 'Jr. Castilla 620', referencia: 'Frente a la plaza principal' },
      { nombre: 'Minimarket Brasil', direccion: 'Av. Brasil 3800', referencia: 'Cerca al malecón' },
      { nombre: 'Tienda Echenique', direccion: 'Jr. Echenique 450', referencia: 'Al lado de la iglesia' },
    ],
    'San Miguel': [
      { nombre: 'Bodega San Miguel', direccion: 'Av. Universitaria 2200', referencia: 'Frente a Plaza San Miguel' },
      { nombre: 'Minimarket Costanera', direccion: 'Av. Costanera 1500', referencia: 'Cerca al malecón' },
      { nombre: 'Tienda Riva Agüero', direccion: 'Av. Riva Agüero 1400', referencia: 'Frente al parque' },
    ],
    'Barranco': [
      { nombre: 'Bodega Barranco', direccion: 'Av. Grau 620', referencia: 'Frente al puente de los suspiros' },
      { nombre: 'Minimarket Pedro de Osma', direccion: 'Av. Pedro de Osma 220', referencia: 'Cerca a la plaza' },
      { nombre: 'Tienda El Faro', direccion: 'Jr. Centenario 130', referencia: 'Frente al faro' },
    ],
    'Chorrillos': [
      { nombre: 'Bodega Chorrillos', direccion: 'Av. Huaylas 580', referencia: 'Frente a la plaza Matriz' },
      { nombre: 'Minimarket Los Cedros', direccion: 'Av. Los Cedros 340', referencia: 'Cerca a la villa militar' },
      { nombre: 'Tienda La Curva', direccion: 'Av. Defensores del Morro 1600', referencia: 'Frente al morro solar' },
    ],
    'Surquillo': [
      { nombre: 'Bodega Surquillo', direccion: 'Av. Angamos 1800', referencia: 'Frente al mercado N°2' },
      { nombre: 'Minimarket Villarán', direccion: 'Av. Villarán 900', referencia: 'Cerca al estadio municipal' },
      { nombre: 'Tienda Recavarren', direccion: 'Av. Recavarren 500', referencia: 'Al lado de la municipalidad' },
    ],
    'Los Olivos': [
      { nombre: 'Bodega Los Olivos', direccion: 'Av. Naranjal 1100', referencia: 'Cerca al mercado Covida' },
      { nombre: 'Minimarket Covida', direccion: 'Av. Antúnez de Mayolo 900', referencia: 'Dentro de la urb. Covida' },
      { nombre: 'Tienda Villa Sol', direccion: 'Av. Universitaria 5400', referencia: 'Frente al paradero' },
    ],
    'San Martín de Porres': [
      { nombre: 'Bodega SMP', direccion: 'Av. Perú 3200', referencia: 'Frente al mercado Caquetá' },
      { nombre: 'Minimarket Dueñas', direccion: 'Av. Dueñas 420', referencia: 'Cerca a la municipalidad' },
      { nombre: 'Tienda Tomás Valle', direccion: 'Av. Tomás Valle 1500', referencia: 'Frente al hospital' },
    ],
    'Comas': [
      { nombre: 'Bodega Comas', direccion: 'Av. Túpac Amaru 5200', referencia: 'Cerca a MegaPlaza' },
      { nombre: 'Minimarket Retablo', direccion: 'Av. El Retablo 700', referencia: 'Dentro de la urb. El Retablo' },
      { nombre: 'Tienda La Pascana', direccion: 'Av. La Pascana 300', referencia: 'Frente al mercado' },
    ],
    'Independencia': [
      { nombre: 'Bodega Independencia', direccion: 'Av. Los Jazmines 408', referencia: 'Cerca al colegio 3048 Santiago Antúnez de Mayolo' },
    ],
    'San Juan de Lurigancho': [
      { nombre: 'Bodega SJL', direccion: 'Av. Próceres 4800', referencia: 'Frente a la estación del tren' },
      { nombre: 'Minimarket Canto Grande', direccion: 'Av. Canto Grande 900', referencia: 'Cerca al mercado' },
      { nombre: 'Tienda Bayóvar', direccion: 'Av. Bayóvar 600', referencia: 'Frente al paradero' },
    ],
    'Santa Anita': [
      { nombre: 'Bodega Santa Anita', direccion: 'Av. Los Eucaliptos 800', referencia: 'Frente al óvalo' },
      { nombre: 'Minimarket Mall Aventura', direccion: 'Av. La Cultura 2100', referencia: 'Dentro del mall' },
      { nombre: 'Tienda Colectora', direccion: 'Av. Colectora 350', referencia: 'Cerca a la municipalidad' },
    ],
    'Ate': [
      { nombre: 'Bodega Ate', direccion: 'Av. Nicolás Ayllón 4200', referencia: 'Frente al mercado Ceres' },
      { nombre: 'Minimarket Santa Clara', direccion: 'Av. Santa Clara 600', referencia: 'Dentro del centro comercial' },
      { nombre: 'Tienda Salamanca', direccion: 'Av. Los Quechuas 1200', referencia: 'Frente al parque' },
    ],
  };

  formPago: any = {
    distrito: 'Independencia',
    direccionDetalle: '',
    referencia: '',
    nombreTarjeta: '',
    numeroCelular: '',
    correoYape: '',
    tokenYape: '',
    numeroOperacion: '',
    puntoSeleccionado: '',
    // esUrgente = envío a domicilio (nombre histórico); envioUrgente = prioridad S/ 10.
    esUrgente: false,
    envioUrgente: false
  };

  // --- VARIABLES DE STRIPE ---
  stripe: Stripe | null = null;
  cardNumberElement: StripeCardNumberElement | null = null;
  cardExpiryElement: StripeCardExpiryElement | null = null;
  cardCvcElement: StripeCardCvcElement | null = null;
  stripeInicializado: boolean = false; 
  procesandoPago: boolean = false; 

  constructor(
    private readonly cartService: CartService,
    private readonly router: Router,
    private readonly pagoService: PagoService,
    private readonly pedidoService: PedidoService,
    private readonly authService: AuthService,
    private readonly recetasService: RecetasService,
    private readonly mapaService: MapaRutaService,
    private readonly promocionService: PromocionService,
    private readonly horarioService: HorarioService
  ) {}

  // --- HORARIO DE ATENCIÓN ---
  horario: HorarioActual | null = null;
  private horarioTimer?: ReturnType<typeof setTimeout>;

  /** Consulta qué opciones de entrega se pueden elegir ahora y vuelve a consultar al cambiar de franja. */
  private cargarHorario(): void {
    if (this.horarioTimer) clearTimeout(this.horarioTimer);
    this.horarioService.actual().subscribe({
      next: (h) => {
        this.horario = h;
        // Cada minuto, o justo después del próximo cambio de franja si llega antes.
        const ms = Math.min(60, Math.max(1, h.segundosHastaCambio) + 2) * 1000;
        this.horarioTimer = setTimeout(() => this.cargarHorario(), ms);
      },
      // Si falla, no se bloquea nada en pantalla: el backend valida igual al pagar.
      error: () => { this.horarioTimer = setTimeout(() => this.cargarHorario(), 60000); }
    });
  }

  private codigoOpcion(op: 'recojo' | 'envio' | 'urgente'): OpcionEntrega {
    return op === 'recojo' ? 'RECOJO' : op === 'envio' ? 'ENVIO' : 'URGENTE';
  }

  opcionDisponible(op: 'recojo' | 'envio' | 'urgente'): boolean {
    return !this.horario || this.horario.opciones.includes(this.codigoOpcion(op));
  }

  /** Texto bajo una opción deshabilitada por el horario. */
  motivoOpcion(op: 'recojo' | 'envio' | 'urgente'): string {
    if (this.opcionDisponible(op) || !this.horario) return '';
    return this.horario.franja === 'NOCTURNA'
      ? 'Disponible de 7:00 a. m. a 10:00 p. m.'
      : 'Disponible de 7:00 a. m. a 11:00 p. m.';
  }

  /** Aviso del horario para la opción elegida (pedido programado o recojo de último momento). */
  get avisoHorario(): string {
    const h = this.horario;
    if (!h) return '';
    if (h.franja === 'CERRADO') {
      return this.formPago.esUrgente
        ? `Estamos fuera del horario de atención. Tu envío saldrá mañana desde las ${horaLima(h.deliveryDesde)}.`
        : `Estamos fuera del horario de atención. Podrás recoger tu pedido mañana desde las ${horaLima(h.recojoDesde)}.`;
    }
    if (h.franja === 'NOCTURNA') {
      if (!this.formPago.esUrgente && h.segundosHastaCambio <= 600) {
        return 'Estamos por cerrar: tendrás 10 minutos para recoger tu pedido. Si no llegas, estará disponible mañana desde las 7:00 a. m.';
      }
      return h.mensaje ?? '';
    }
    return '';
  }

  async ngOnInit() {
    // 1. Verificar si el usuario está autenticado, si no, redirigir al login
    const token = this.authService.getToken();
    if (!token) {
      this.router.navigate(['/login']); // Redirigir si no hay sesión
      return;
    }

    this.cargarHorario();

    // Mantener la página sincronizada con el carrito real del servidor.
    // Si una reserva de 2 h vence mientras el usuario está aquí, el backend
    // elimina la línea, avisa con un toast y aquí se recalculan los totales.
    this.cartSub = this.cartService.items$.subscribe((items) => {
    this.productosCarrito = items;
    this.requiereReceta = this.mostrarRecetas
      && items.some(item => this.requiereRecetaMedica(item.producto.nombre));
    this.calcularTotales();
  });

  this.productosCarrito = this.cartService.getItems();
  this.calcularTotales();

  // Reglas de promociones por conjunto: se necesitan para repartir el descuento entre las filas.
  this.promosSub = this.promocionService.reglas$.subscribe((reglas) => {
    this.reglasPromo = reglas;
    this.calcularTotales();
  });
  this.promocionService.cargarReglas().subscribe({ error: () => {} });

    this.subtotal = this.cartService.getTotal();
    this.productosCarrito = this.cartService.getItems();
    this.subtotalOriginal = this.productosCarrito.reduce((acc, item) => {
      return acc + (item.producto.precioVenta * item.cantidad);
    }, 0);
    this.calcularTotales();

    // 2. Si el carrito está vacío, no hay nada que pagar
    if (this.subtotal === 0) {
      this.router.navigate(['/catalogo']);
      return;
    }

    // Verificar si requiere receta (solo si el flujo está visible)
    this.requiereReceta = this.mostrarRecetas && this.productosCarrito.some(item => this.requiereRecetaMedica(item.producto.nombre));

    // Pedir el carrito al servidor: limpia reservas vencidas y avisa al usuario.
    this.cartService.refrescarCarrito();

    // Punto de recojo por defecto: Botica Anita (único local)
    this.formPago.puntoSeleccionado = 'Bodega Independencia';
    this.onPuntoRecojoChange();

    // 3. Inicializamos Stripe con tu clave pública
    // ¡REEMPLAZA ESTO CON TU CLAVE REAL!
    this.stripe = await loadStripe('pk_test_51UTDWtB9zD3sDEYE12Dh7Jn4mBZeR21FNqbTTMeF7BYlMNLhYhrCdTMLkAVPtGbGW2hLatVxmrtrmFmLTtPVW7tN00bn92lKEK');
  }

  ngOnDestroy(): void {
    if (this.horarioTimer) clearTimeout(this.horarioTimer);
    this.cartSub?.unsubscribe();
    this.promosSub?.unsubscribe();
    if (this.redireccionTimer) clearTimeout(this.redireccionTimer);
  }

  ngAfterViewChecked() {
    if (this.metodoSeleccionado === 'TARJETA' && this.stripe && !this.stripeInicializado) {
      const elements = this.stripe.elements();
      
      const style = {
        base: {
          color: '#334155',
          fontFamily: '"Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          fontSmoothing: 'antialiased',
          fontSize: '14px',
          '::placeholder': { color: '#94a3b8' }
        },
        invalid: { color: '#e11d48', iconColor: '#e11d48' }
      };

      // Creamos los 3 elementos por separado
      this.cardNumberElement = elements.create('cardNumber', { style, showIcon: true });
      this.cardExpiryElement = elements.create('cardExpiry', { style });
      this.cardCvcElement = elements.create('cardCvc', { style });

      const numDiv = document.getElementById('stripe-card-number');
      if (numDiv) {
        // Inyectamos cada elemento en su respectivo DIV del HTML
        this.cardNumberElement.mount('#stripe-card-number');
        this.cardExpiryElement.mount('#stripe-card-expiry');
        this.cardCvcElement.mount('#stripe-card-cvc');
        this.stripeInicializado = true;

        // Escuchar errores en cualquiera de los 3 campos
        const handleChange = (event: any) => {
          const displayError = document.getElementById('card-errors');
          if (event.error) {
            displayError!.textContent = event.error.message;
          } else {
            displayError!.textContent = '';
          }
        };

        this.cardNumberElement.on('change', handleChange);
        this.cardExpiryElement.on('change', handleChange);
        this.cardCvcElement.on('change', handleChange);
      }
    }
  }

  seleccionarMetodo(metodo: 'TARJETA' | 'YAPE' | 'PLIN' | 'SIP') {
    this.metodoSeleccionado = metodo;
    this.mensajeError = '';
    this.mensajeExito = '';
    this.yapePaso = 1;

    if (metodo === 'SIP' && !this.sipInfo) {
      this.pagoService.obtenerInfoSip().subscribe({
        next: (info) => (this.sipInfo = info),
        error: () => (this.mensajeError = 'No se pudo cargar los datos de SIP. Intenta nuevamente.')
      });
    }

    if (metodo === 'PLIN' && !this.plinInfo) {
      this.pagoService.obtenerInfoPlin().subscribe({
        next: (info) => (this.plinInfo = info),
        error: () => (this.mensajeError = 'No se pudo cargar los datos de Plin. Intenta nuevamente.')
      });
    }
    
    // Desmontar los 3 elementos si se cambia a Yape
    if (metodo !== 'TARJETA') {
        this.stripeInicializado = false;
        if (this.cardNumberElement) { this.cardNumberElement.destroy(); this.cardNumberElement = null; }
        if (this.cardExpiryElement) { this.cardExpiryElement.destroy(); this.cardExpiryElement = null; }
        if (this.cardCvcElement) { this.cardCvcElement.destroy(); this.cardCvcElement = null; }
    }
  }

  copiarNumeroSip() {
    if (!this.sipInfo?.numero) return;
    navigator.clipboard?.writeText(this.sipInfo.numero).then(() => {
      this.sipCopiado = true;
      setTimeout(() => (this.sipCopiado = false), 2000);
    });
  }

  /** Plin, SIP y Yape con QR se registran con el número de operación de la transferencia. */
  pagaConNumeroOperacion(): boolean {
    return this.metodoSeleccionado === 'PLIN' || this.metodoSeleccionado === 'SIP'
      || (this.metodoSeleccionado === 'YAPE' && this.yapeModo === 'QR');
  }

  cambiarModoYape(modo: 'CODIGO' | 'QR') {
    this.yapeModo = modo;
    this.mensajeError = '';
    this.mensajeExito = '';
  }

  /** Copia el monto exacto del pedido (para pegarlo en Plin/SIP si el QR no lo trae). */
  copiarMonto() {
    navigator.clipboard?.writeText(Number(this.total).toFixed(2)).then(() => {
      this.montoCopiado = true;
      setTimeout(() => (this.montoCopiado = false), 2000);
    });
  }

  copiarNumeroPlin() {
    if (!this.plinInfo?.numero) return;
    navigator.clipboard?.writeText(this.plinInfo.numero).then(() => {
      this.plinCopiado = true;
      setTimeout(() => (this.plinCopiado = false), 2000);
    });
  }

  onTipoEnvioChange() {
    this.formPago.direccionDetalle = '';
    this.formPago.referencia = '';
    this.formPago.puntoSeleccionado = '';
    this.calcularTotales();
  }

  /** Recibe el punto de entrega confirmado en el mapa de Google. */
  onUbicacionEntrega(ubicacion: UbicacionEntrega): void {
    this.formPago.direccionDetalle = ubicacion.direccion;

    // Solo aceptamos distritos reconocidos para no bloquear por etiquetas
    // genéricas como "Lima" o "Perú" que devuelve el geocodificador.
    const detectado = (ubicacion.distrito || '').trim().toLowerCase();
    const oficial = this.distritosLima.find((d) => d.toLowerCase() === detectado);
    if (oficial) this.formPago.distrito = oficial;

    this.coordsSeleccionadas = [ubicacion.lat, ubicacion.lng];
    this.mensajeError = '';
  }

  /** El usuario está reescribiendo la dirección: invalidar la selección previa. */
  onDireccionEditada(): void {
    this.formPago.direccionDetalle = '';
    this.coordsSeleccionadas = null;
  }

  onPuntoRecojoChange() {
    const selectedNombre = this.formPago.puntoSeleccionado;
    const puntos = this.puntosRecojoPorDistrito[this.formPago.distrito];
    if (puntos) {
      const punto = puntos.find(p => p.nombre === selectedNombre);
      if (punto) {
        this.formPago.direccionDetalle = `${punto.nombre} - ${punto.direccion}`;
        this.formPago.referencia = punto.referencia;
      }
    }
  }

  // --- MÉTODOS YAPE Y CUPÓN MANTENIDOS INTACTOS ---
  async enviarCodigoYape() {
    this.mensajeError = '';
    this.mensajeExito = '';
    const cel = this.formPago.numeroCelular;
    const correo = this.formPago.correoYape.trim();

    if (cel.length !== 9 || !cel.startsWith('9')) {
      this.mensajeError = 'Ingresa un número de 9 dígitos que empiece con 9.';
      return;
    }
    if (!correo || !correo.includes('@')) {
      this.mensajeError = 'Ingresa un correo válido donde recibirás el código.';
      return;
    }

    this.enviandoCodigo = true;
    this.codigoYapeGenerado = Math.floor(100000 + Math.random() * 900000).toString();
    this.correoDestino = correo;

    try {
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id:  EMAILJS_SERVICE_ID,
          template_id: EMAILJS_TEMPLATE_ID,
          user_id:     EMAILJS_PUBLIC_KEY,
          template_params: { to_email: correo, celular: cel, codigo: this.codigoYapeGenerado }
        })
      });

      if (res.ok) {
        this.mensajeExito = `Código enviado a ${correo}. Revisa tu bandeja.`;
        this.yapePaso = 2;
      } else {
        const err = await res.text();
        this.mensajeError = `No se pudo enviar el código (${err}).`;
      }
    } catch {
      this.mensajeError = 'Error de conexión. Intenta nuevamente.';
    } finally {
      this.enviandoCodigo = false;
    }
  }

  private redondear(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/** Precio que paga el cliente: el de oferta si existe, si no el normal. */
private precioFinal(producto: any): number {
  const normal = Number(producto.precioVenta) || 0;
  const oferta = Number(producto.precioConDescuento);
  return oferta > 0 && oferta < normal ? oferta : normal;
}

/** Precio regular de UNA unidad de la línea (sin oferta), para mostrarlo tachado. */
precioRegularLinea(item: any): number {
  return this.cartService.precioRegularDeLinea(item);
}

/** Oferta de catálogo del producto: porcentaje, etiqueta ("Liquidación 30% dscto.") y si expiró. */
getDiscountInfo(producto: any): { percentage: number; message: string; isExpired: boolean } {
  return this.cartService.getDiscountInfo(producto);
}

/** Total de la línea SIN promociones por conjunto (precio de catálogo ya con oferta). */
private montoLinea(item: CartItem): number {
  return this.redondear(this.cartService.precioFinalDeLinea(item as any) * item.cantidad);
}

/** Descuento de promociones por conjunto que le corresponde a esta línea. */
descuentoPromoDeLinea(item: CartItem): number {
  return this.descuentoPorLinea.get(this.cartService.claveLinea(item)) ?? 0;
}

/** Total de la línea YA con la promoción aplicada: lo que se cobra por esa fila. */
precioNetoLinea(item: CartItem): number {
  return this.redondear(this.montoLinea(item) - this.descuentoPromoDeLinea(item));
}

/** true si la fila tiene algún descuento que mostrar tachando el precio anterior. */
hayDescuentoLinea(item: CartItem): boolean {
  const regular = this.redondear(this.cartService.precioRegularDeLinea(item as any) * item.cantidad);
  return this.precioNetoLinea(item) < regular;
}

/** Etiqueta de la promoción aplicada a esta línea ("Promo: Pañales Pampers 3x2") o null. */
promoDeLinea(item: CartItem): string | null {
  if (this.descuentoPromoDeLinea(item) <= 0) return null;
  const idProducto = item?.producto?.idProducto;
  const promo = this.reglasPromo.find(
    (p) => p.items.some((i) => i.idProducto === idProducto)
      && this.promosAplicadas.some((a) => a.id === p.id));
  return promo ? `Promo: ${promo.titulo}` : null;
}

/**
 * Reparte el descuento de cada promoción entre las líneas que participan en ella,
 * en proporción al monto de catálogo de cada fila. Así el precio neto que se
 * muestra arriba suma exacto al subtotal del desglose de abajo.
 */
private asignarDescuentosPorLinea(): void {
  this.descuentoPorLinea = new Map<string, number>();
  if (this.descuentoPromos <= 0) return;

  const lineas = this.productosCarrito.filter(
    (it) => it?.producto?.idProducto != null
      && !this.cartService.getDiscountInfo(it.producto).isExpired);
  const montos = new Map<string, number>();
  for (const linea of lineas) montos.set(this.cartService.claveLinea(linea), this.montoLinea(linea));

  for (const promo of this.reglasPromo) {
    const aplicada = this.promosAplicadas.find((p) => p.id === promo.id);
    if (!aplicada || aplicada.descuento <= 0) continue;

    const idsPromo = new Set(promo.items.map((i) => i.idProducto));
    const participantes = lineas.filter((l) => idsPromo.has(l.producto.idProducto));
    if (participantes.length === 0) continue;

    const pesoTotal = participantes.reduce((s, l) => s + (montos.get(this.cartService.claveLinea(l)) ?? 0), 0);
    if (pesoTotal <= 0) continue;

    // Proporción por monto + ajuste de redondeo en la fila de mayor monto,
    // para que la suma de las partes sea exactamente el descuento de la promo.
    const claves = participantes.map((l) => this.cartService.claveLinea(l));
    const partes = claves.map((k) =>
      this.redondear(aplicada.descuento * ((montos.get(k) ?? 0) / pesoTotal)));
    const dif = this.redondear(aplicada.descuento - partes.reduce((a, b) => a + b, 0));
    if (dif !== 0) {
      let iMax = 0;
      claves.forEach((k, i) => { if ((montos.get(k) ?? 0) > (montos.get(claves[iMax]) ?? 0)) iMax = i; });
      partes[iMax] = this.redondear(partes[iMax] + dif);
    }

    claves.forEach((k, i) => {
      this.descuentoPorLinea.set(k, this.redondear((this.descuentoPorLinea.get(k) ?? 0) + partes[i]));
    });
  }
}

/**
 * Monto sobre el que se calcula el cupón: solo los productos SIN oferta de catálogo.
 * Misma regla que PagoService.calcularDescuentoCupon del backend, para que el
 * descuento mostrado sea exactamente el que se cobra.
 */
private baseCuponElegible(): number {
  return this.redondear(this.productosCarrito.reduce((acc, item) => {
    const producto = item.producto;
    const venta = Number(producto?.precioVenta) || 0;
    const conDescuento = producto?.precioConDescuento != null ? Number(producto.precioConDescuento) : null;
    const tieneOferta = venta > 0 && conDescuento != null && conDescuento < venta;
    if (tieneOferta) return acc; // el cupón no aplica a productos ya rebajados
    return acc + this.cartService.precioFinalDeLinea(item as any) * item.cantidad;
  }, 0));
}


private quitarCupon(): void {
  this.cuponAplicado = false;
  this.codigoAplicado = '';
  this.porcentajeCupon = 0;
  this.descuento = 0;
}

aplicarCupon() {
  this.mensajeError = '';
  const cod = this.codigoCupon.trim().toUpperCase();

  if (!cod) {
    this.mensajeError = 'Ingresa un código de cupón.';
    return;
  }
  if (this.cuponAplicado) {
    this.mensajeError = 'Ya has aplicado un cupón a este pedido.';
    return;
  }

  this.pagoService.validarCupon(cod).subscribe({
    next: (res) => {
      if (!res.valido) {
        this.mensajeError = 'Cupón no válido.';
        return;
      }
      this.porcentajeCupon = Number(res.valorDescuento) || 15;
      this.cuponAplicado = true;
      this.codigoAplicado = cod;
      this.calcularTotales();
    },
    error: (err) => {
      this.mensajeError = err.error?.error || 'El cupón no es válido o ya fue usado.';
      this.quitarCupon();
      this.calcularTotales();
    }
  });
}

calcularTotales() {
  // Envío
  if (!this.formPago.esUrgente) {
    this.costoEnvio = 0;
  } else if (this.coordsSeleccionadas) {
    const [lat, lng] = this.coordsSeleccionadas;
    const distM = this.mapaService.distanciaM(BOTICA_ANITA.lat, BOTICA_ANITA.lng, lat, lng);
    this.costoEnvio = this.mapaService.costoEnvio(distM / 1000, true, this.formPago.envioUrgente);
    if (Number.isNaN(this.costoEnvio)) this.costoEnvio = this.mapaService.costoEnvio(0, true, this.formPago.envioUrgente);
  } else {
    this.costoEnvio = this.mapaService.costoEnvio(0, true, this.formPago.envioUrgente);
  }
  this.costoEnvio = this.redondear(this.costoEnvio);

  // 1. Precios de catálogo (sin promociones por conjunto).
  this.subtotalOriginal = this.redondear(this.productosCarrito.reduce(
    (acc, item) => acc + this.cartService.precioRegularDeLinea(item as any) * item.cantidad, 0));
  const subtotalCatalogo = this.redondear(this.productosCarrito.reduce(
    (acc, item) => acc + this.montoLinea(item as CartItem), 0));
  this.ahorroOferta = this.redondear(this.subtotalOriginal - subtotalCatalogo);

  // 2. Promociones por conjunto (3x2, combos...): se reparten entre las filas que
  //    participan, de modo que el precio neto de cada producto ya las incluya.
  const promos = this.promocionService.calcularDescuento(this.productosCarrito);
  this.promosAplicadas = promos.aplicadas;
  this.descuentoPromos = promos.total;
  this.asignarDescuentosPorLinea();

  // 3. Cupón: única promoción que se descuenta aparte (solo productos sin oferta).
  const baseCupon = this.baseCuponElegible();
  this.descuento = this.cuponAplicado && baseCupon > 0
    ? this.redondear(baseCupon * this.porcentajeCupon / 100)
    : 0;
  this.avisoCupon = this.cuponAplicado && baseCupon <= 0
    ? 'El cupón solo aplica a productos sin descuento.'
    : '';

  // 4. Subtotal del desglose: suma de los precios NETOS que se muestran en cada fila.
  this.subtotal = this.redondear(this.productosCarrito.reduce(
    (acc, item) => acc + this.precioNetoLinea(item as CartItem), 0));

  // 5. Ahorro total (resumen destacado; no forma parte de la suma del desglose).
  this.ahorroTotal = this.redondear(this.ahorroOferta + this.descuentoPromos + this.descuento);

  // 6. Desglose que cuadra al centavo con el total:
  //    base + IGV = suma de las filas  →  base + IGV − cupón + envío = total
  this.subtotalBase = this.redondear(this.subtotal / 1.18);
  this.igv = this.redondear(this.subtotal - this.subtotalBase);
  this.total = this.redondear(this.subtotal - this.descuento + this.costoEnvio);
}

  // --- PAGO PRINCIPAL ---
  async ejecutarPago() {
    if (this.procesandoPago) return;
    this.mensajeError = '';

    if (!this.opcionDisponible(this.opcionEntrega)) {
      this.mensajeError = this.horario?.franja === 'NOCTURNA'
        ? 'Desde las 10:00 p. m. solo puedes elegir recojo en tienda o envío urgente.'
        : 'Fuera del horario de atención el envío urgente no está disponible. Elige recojo en tienda o envío.';
      return;
    }

    if (!this.formPago.distrito) { this.mensajeError = 'Selecciona el distrito.'; return; }

    // Validar dirección detallada SOLO para delivery. El recojo usa el punto fijo de tienda.
    if (this.formPago.esUrgente) {
      if (!this.formPago.direccionDetalle.trim()) { this.mensajeError = 'Ingresa la dirección.'; return; }
    }

    // Validar cobertura de delivery (solo para envío a domicilio, no recojo en tienda)
    if (this.formPago.esUrgente) {
      // Bloquear si el distrito detectado no es Independencia (la tienda solo entrega ahí).
      if (this.formPago.distrito && this.formPago.distrito !== 'Independencia') {
        this.mensajeError = `Solo realizamos delivery en el distrito de Independencia. Tu direccion esta en ${this.formPago.distrito}.`;
        return;
      }
      // Si el usuario seleccionó una sugerencia, usar sus coords exactas (no re-geocodificar).
      if (this.coordsSeleccionadas) {
        const [lat, lng] = this.coordsSeleccionadas;
        const distM = this.mapaService.distanciaM(BOTICA_ANITA.lat, BOTICA_ANITA.lng, lat, lng);
        const distKm = distM / 1000;
        if (distKm > RADIO_COBERTURA_KM && distKm <= 50) {
          this.mensajeError = `Tu direccion esta a ${distKm.toFixed(1)} km de la botica. Solo entregamos hasta ${RADIO_COBERTURA_KM} km.`;
          return;
        }
        if (distKm > 50) {
          // Coords sospechosas: dejar que el backend valide.
        }
      } else {
        const cobertura = await this.mapaService.validarCoberturaDelivery(
          this.formPago.direccionDetalle,
          this.formPago.distrito
        );
        if (cobertura.distKm === Infinity) {
          this.mensajeError = 'No pudimos verificar la direccion. Selecciona una sugerencia del autocompletado.';
          return;
        }
        const distKm = cobertura.distKm;
        if (distKm <= 50 && !cobertura.dentro) {
          this.mensajeError = `Tu direccion esta a ${distKm.toFixed(1)} km de la botica. Solo entregamos hasta ${RADIO_COBERTURA_KM} km.`;
          return;
        }
        this.coordsSeleccionadas = cobertura.coords ?? null;
      }
    } else {
      // Recojo: desactivar validaciones de entrega a domicilio.
      this.coordsSeleccionadas = null;
    }

    if (this.requiereReceta && !this.recetaSubidaExito) {
        this.mensajeError = 'Debes subir y vincular tu receta médica para continuar.';
        return;
    }

    if (this.metodoSeleccionado === 'TARJETA') {
        if (!this.formPago.nombreTarjeta.trim()) {
            this.mensajeError = 'Ingresa el nombre del titular de la tarjeta.';
            return;
        }
        if (!this.stripe || !this.cardNumberElement) {
            this.mensajeError = 'Stripe no está inicializado. Recarga la página.';
            return;
        }

        this.procesandoPago = true;

        try {
            // 1. Crear el intento de pago en el servidor
             const datosParaIntent = {
                 monto: this.total,
                 moneda: 'pen',
                 codigoCupon: this.cuponAplicado ? this.codigoAplicado : null,
                 direccionEnvio: `${this.formPago.direccionDetalle}, ${this.formPago.distrito}`,
                 distrito: this.formPago.distrito,
                 latitudEntrega: this.coordsSeleccionadas ? this.coordsSeleccionadas[0] : null,
                 longitudEntrega: this.coordsSeleccionadas ? this.coordsSeleccionadas[1] : null,
                 metodoPago: this.metodoSeleccionado,
                 esUrgente: this.formPago.esUrgente,
                 envioUrgente: this.formPago.esUrgente && this.formPago.envioUrgente,
                 idReceta: this.recetaSubidaId
             };

            const intentResponse: any = await firstValueFrom(this.pagoService.crearPaymentIntent(datosParaIntent));
            
            // 2. Stripe procesa la tarjeta de forma segura en el frontend
            const confirmResult = await this.stripe.confirmCardPayment(intentResponse.clientSecret, {
                payment_method: {
                    card: this.cardNumberElement,
                    billing_details: { name: this.formPago.nombreTarjeta }
                }
            });

            if (confirmResult.error) {
                this.mensajeError = confirmResult.error.message || 'Error al procesar la tarjeta.';
                this.procesandoPago = false;
                return;
            }

            // 3. Confirmación exitosa, guardamos en la Base de Datos
            if (confirmResult.paymentIntent?.status === 'succeeded') {
                this.finalizarPedidoEnBackend();
            }

        } catch (error: any) {
            this.mensajeError = error.error?.error || 'Error de comunicación con el servidor.';
            this.procesandoPago = false;
        }

    } else if (this.metodoSeleccionado === 'SIP') {
        // El cliente ya transfirió desde su app; registramos el número de operación junto al pedido.
        const operacion = (this.formPago.numeroOperacion || '').trim();
        if (!/^\d{6,12}$/.test(operacion)) {
            this.mensajeError = 'Ingresa el número de operación de tu transferencia SIP (6 a 12 dígitos).';
            return;
        }
        this.procesandoPago = true;
        this.finalizarPedidoEnBackend();
    } else if (this.metodoSeleccionado === 'PLIN') {
        // El cliente ya transfirió desde su app; registramos el número de operación
        // y la botica lo verifica antes de confirmar el pedido.
        const operacion = (this.formPago.numeroOperacion || '').trim();
        if (!/^\d{6,12}$/.test(operacion)) {
            this.mensajeError = 'Ingresa el número de operación de tu transferencia Plin (6 a 12 dígitos).';
            return;
        }
        this.procesandoPago = true;
        this.finalizarPedidoEnBackend();
    } else if (this.yapeModo === 'QR') {
        // Yape con QR: el cliente ya pagó desde su app; registramos el número de operación junto al pedido.
        const operacion = (this.formPago.numeroOperacion || '').trim();
        if (!/^\d{6,12}$/.test(operacion)) {
            this.mensajeError = 'Ingresa el número de operación de tu pago Yape (6 a 12 dígitos).';
            return;
        }
        this.procesandoPago = true;
        this.finalizarPedidoEnBackend();
    } else {
        // Lógica de Yape intacta
        if (this.yapePaso === 1) { this.mensajeError = 'Verifica tu código Yape.'; return; }
        if (this.formPago.tokenYape !== this.codigoYapeGenerado) {
            this.mensajeError = 'Código Yape incorrecto.'; return;
        }
        this.procesandoPago = true;
        this.finalizarPedidoEnBackend();
    }
  }

  // Finaliza el proceso y muestra la pantalla de éxito
  private finalizarPedidoEnBackend() {
        const datosPago = {
            metodoPago: this.metodoSeleccionado,
            codigoCupon: this.cuponAplicado ? this.codigoAplicado : null,
            direccionEnvio: `${this.formPago.direccionDetalle}, ${this.formPago.distrito}`,
            distrito: this.formPago.distrito,
            latitudEntrega: this.coordsSeleccionadas ? this.coordsSeleccionadas[0] : null,
            longitudEntrega: this.coordsSeleccionadas ? this.coordsSeleccionadas[1] : null,
            esUrgente: this.formPago.esUrgente,
            envioUrgente: this.formPago.esUrgente && this.formPago.envioUrgente,
            idReceta: this.recetaSubidaId,
            numeroOperacion: this.pagaConNumeroOperacion() ? this.formPago.numeroOperacion.trim() : null
        };

      this.pagoService.procesarPago(datosPago).subscribe({
          next: () => {
              this.folioGenerado = `FC-${Math.floor(Math.random() * 100000).toString().padStart(5, '0')}`;
              this.direccionFinal = `${this.formPago.direccionDetalle}, ${this.formPago.distrito}, Lima`;
              this.pagoPendienteVerificacion = this.pagaConNumeroOperacion();
              this.pagoExitoso = true;
              this.procesandoPago = false;

              this.cartService.clear();
              // El pedido ya quedó registrado: invalidamos la caché del historial.
              // Dejamos ver la animación de éxito (check + barra) antes de navegar.
              this.pedidoService.invalidarCache();
              if (this.redireccionTimer) clearTimeout(this.redireccionTimer);
              this.redireccionTimer = setTimeout(() => {
                if (this.pagoPendienteVerificacion) {
                  this.router.navigate(['/perfil'], { queryParams: { seccion: 'pedidos' } });
                } else {
                  this.router.navigate(['/catalogo']);
                }
              }, 4000);
          },
          error: (err) => {
              this.mensajeError = err.error?.error || 'Error al crear el pedido final.';
              this.procesandoPago = false;
          }
      });
  }

  // --- LÓGICA DE RECETA CHECKOUT ---

  requiereRecetaMedica(nombre: string): boolean {
    if (!nombre) return false;
    const n = nombre.toLowerCase();
    return n.includes('clonazepam') || n.includes('losartan') || n.includes('losartán');
  }

  onRecetaFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.recetaFile = input.files[0];
      this.recetaFileName = input.files[0].name;
    }
  }

  subirRecetaCheckout(): void {
    this.recetaMensajeError = '';
    this.recetaMensajeExito = '';

    if (!this.recetaForm.medicoId.trim()) {
      this.recetaMensajeError = 'Por favor, ingresa el nombre/colegiatura del médico.';
      return;
    }
    if (!this.recetaFile) {
      this.recetaMensajeError = 'Por favor, selecciona el archivo de la receta médica.';
      return;
    }

    this.subiendoReceta = true;

    // 1. Subir documento a Supabase
    this.recetasService.subirDocumento(this.recetaFile).subscribe({
      next: (uploadRes: { url: string }) => {
        // 2. Crear receta en base de datos
        const usuario = this.authService.getCurrentUser();
        const nuevaReceta: RecetaMedica = {
          pacienteId: usuario?.id ? usuario.id.toString() : '',
          medicoId: this.recetaForm.medicoId,
          medicamentos: this.productosCarrito
            .filter(item => this.requiereRecetaMedica(item.producto.nombre))
            .map(item => ({ nombre: item.producto.nombre, dosis: `${item.cantidad} u.` })),
          fechaEmision: this.recetaForm.fechaEmision,
          estado: 'en_espera',
          documentoUrl: uploadRes.url
        };

        this.recetasService.cargarReceta(nuevaReceta).subscribe({
          next: (savedReceta: RecetaMedica) => {
            this.subiendoReceta = false;
            this.recetaSubidaId = savedReceta.idReceta || parseInt(savedReceta.id || '0', 10);
            this.recetaSubidaExito = true;
            this.recetaMensajeExito = '¡Receta médica subida y vinculada con éxito!';
          },
          error: (err: any) => {
            this.subiendoReceta = false;
            this.recetaMensajeError = 'Error al registrar la receta en la base de datos.';
            console.error('Error al registrar receta:', err);
          }
        });
      },
      error: (err: any) => {
        this.subiendoReceta = false;
        this.recetaMensajeError = 'Error al subir la imagen del documento de receta.';
        console.error('Error al subir receta:', err);
      }
    });
  }
}
