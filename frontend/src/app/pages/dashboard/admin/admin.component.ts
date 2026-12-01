import { Component, HostListener, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { AdminService } from '../../../services/admin.service';
import { AuthModalService } from '../../../services/auth-modal.service';
import { RecetasService, RecetaMedica } from '../../../services/recetas.service';
import { ComboService } from '../../../services/combo.service';

/** Co-compras mínimas para sugerir un combo: con menos no hay evidencia de que se compren juntos. */
const MIN_COCOMPRAS_COMBO = 3;
/** Distrito de las ventas sin dirección reconocible (recojo o venta en tienda): la botica está en Independencia. */
const DISTRITO_POR_DEFECTO = 'Independencia / Tienda';
import { fechaComoDate } from '../../../services/fecha-util';
import { environment } from '../../../../environments/environment';

/** Fila de la tabla "Alertas de inventario": producto con poco stock o lote por vencer. */
/** Fila de la tabla de inventario: cabecera de categoría, cabecera de subcategoría o producto. */
type FilaInventario =
  | { tipo: 'categoria' | 'subcategoria'; nombre: string; total: number; continuacion: boolean }
  | { tipo: 'producto'; prod: any };

type AlertaInventario =
  | { tipo: 'stock'; prod: any; categoria: string }
  | { tipo: 'lote'; lote: any };

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.css',
})
export class AdminDashboardComponent implements OnInit {
  activeTab: 'resumen' | 'ventas' | 'inventario' | 'reportes' | 'predicciones' | 'recetas' | 'cupones' = 'resumen';
  adminUser: any = null;

  // Flag para mostrar/ocultar todo el flujo de recetas (ver environment.mostrarRecetas)
  readonly mostrarRecetas = environment.mostrarRecetas ?? false;

  // Variables Campaña de Cupones
  usuarios: any[] = [];
  cargandoUsuarios: boolean = false;
  /** Texto del buscador de "Clientes Registrados" (pestaña de cupones). */
  busquedaCliente = '';

  /** Clientes que coinciden con el buscador: nombre y apellido, correo o ID, sin importar tildes ni mayúsculas. */
  get usuariosFiltrados(): any[] {
    const normalizar = (t: unknown) =>
      String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const palabras = normalizar(this.busquedaCliente).trim().replace(/^#/, '').split(/\s+/).filter(Boolean);
    if (palabras.length === 0) return this.usuarios;
    return this.usuarios.filter(u => {
      const texto = normalizar(`${u.nombre} ${u.apellido} ${u.email} ${u.id}`);
      return palabras.every(p => texto.includes(p));
    });
  }
  cuponForm = {
    /** Nombre de la promoción: título del correo (el código es aparte, corto y al azar). */
    nombrePromocion: '',
    valorDescuento: 10,
    descripcion: '',
    diasVigencia: 15,
    tipoEnvio: 'TODOS',
    idUsuario: null as number | null
  };
  usuarioSeleccionadoParaCupon: any = null;
  enviandoCupon: boolean = false;

  // Variables Recetas Médicas
  recetas: RecetaMedica[] = [];
  cargandoRecetas: boolean = false;
  recetaParaRechazar: RecetaMedica | null = null;
  motivoRechazo: string = '';

  productos: any[] = [];
  ventas: any[] = [];
  stats: any[] = [];

  searchCliente = '';
  /** Estado de carga del botón "Actualizar" de la tabla de ventas. */
  ventasCargando = false;
  searchProducto = '';
  categoriaFiltro: string = '';

  totalVentas = 0;
  ticketPromedio = 0;
  totalPedidos = 0;
  bajoStockCount = 0;
  /** Estado de carga del botón "Actualizar" de la tarjeta de Inventario. */
  inventarioCargando = false;
  /** Estado de carga del botón "Actualizar" de las alertas de inventario. */
  alertasCargando = false;

  

  // ── Métodos de pago (gráfico de dona) ────────────────────────────────
  metodoPagoModo: 'monto' | 'cantidad' = 'monto';
  metodosPago: Array<{ clave: string; etiqueta: string; color: string; cantidad: number; monto: number; pctCantidad: number; pctMonto: number }> = [];
  donutSegmentos: Array<{ clave: string; color: string; dash: string; offset: number; detalle: string }> = [];
  donutTotal = 0;
  readonly donutRadio = 46;
  readonly donutCircunferencia = 2 * Math.PI * 46;

  // ── Satisfacción del cliente ─────────────────────────────────────────
  satisfaccion: any = null;
  satisfaccionCargando = true;
  satisfaccionError = false;
  satTendenciaPuntos: Array<{ x: number; y: number; promedio: number | null; cantidad: number; semana: string }> = [];
  satTendenciaPath = '';
  readonly estrellas5 = [1, 2, 3, 4, 5];

  selectedVenta: any = null;

  // Variables Lotes
  selectedProductoLotes: any = null;
  lotesProductoActual: any[] = [];
  nuevoLote = { codigoLote: '', cantidadActual: 0, fechaVencimiento: '' };
  loadingLotes = false;

  // Variables Oferta
  productoEnOfertaModal: any = null;
  precioOfertaInput: number = 0;

  combosActivos: any[] = [];

  // Variables Predicción
  topSemana: any[] = [];
  topMes: any[] = [];
  maxTopSemana: number = 0;
  maxTopMes: number = 0;
  sugerenciasCompra: any[] = [];
  sugerenciasDescuento: any[] = [];
  /** Vencimiento real por producto según sus lotes con stock (GET /api/admin/reportes/vencimientos). */
  vencimientosLotes = new Map<number, { proximoVencimiento: string | null; unidadesVigentes: number; unidadesVencidas: number }>();
  mostrarCompraCollapse: boolean = false;
  mostrarDescuentoCollapse: boolean = false;

  // Nuevas Predicciones
  // Variable para controlar si el bloque se muestra u oculta
mostrarDemandaEstacional: boolean = true;

// Método para ocultar la sección
ocultarDemandaEstacional(): void {
  this.mostrarDemandaEstacional = false;
}
  prediccionQuiebreStock: any[] = [];
  prediccionDemandaEstacional: any[] = [];
  prediccionDemandaLocalizada: any[] = [];
  prediccionVentaCruzada: any[] = [];

  mostrarQuiebreCollapse: boolean = true;
  mostrarEstacionalCollapse: boolean = false;
  mostrarLocalizadaCollapse: boolean = false;
  mostrarCruzadaCollapse: boolean = false;

  mensajeExito: string = '';

  // ===== PAGINACIÓN (20 por página) =====
  ventasPage = 1;
  ventasPageSize = 20;
  productosPage = 1;
  productosPageSize = 20;
  lotesPage = 1;
  lotesPageSize = 20;
  ventaCruzadaPage = 1;
  ventaCruzadaPageSize = 6;
  descuentosPage = 1;
  descuentosPageSize = 10;
  clientesPage = 1;
  clientesPageSize = 20;

  // ── Propiedades computadas paginadas ──
  get ventasPaginado(): any[] {
    const start = (this.ventasPage - 1) * this.ventasPageSize;
    return this.filteredVentas.slice(start, start + this.ventasPageSize);
  }
  get totalVentasPages(): number { return Math.ceil(this.filteredVentas.length / this.ventasPageSize) || 1; }
  nextVentasPage() { if (this.ventasPage < this.totalVentasPages) this.ventasPage++; }
  prevVentasPage() { if (this.ventasPage > 1) this.ventasPage--; }
  setVentasPage(p: number) { this.ventasPage = Math.max(1, Math.min(p, this.totalVentasPages)); }

  /**
   * Filas de la página actual del inventario: cabecera de categoría, cabecera de subcategoría y productos.
   * Los productos se ORDENAN antes de paginar (categoría → subcategoría → nombre), así cada categoría queda en un
   * solo bloque continuo; si no cabe en una página, sigue en la siguiente marcada como "continuación".
   * Los contadores de las cabeceras son totales reales (con los filtros activos), no solo de la página.
   */
  get filasInventario(): FilaInventario[] {
    const { ordenados, totalPorCategoria, totalPorSubcategoria } = this.inventarioOrdenado;
    const start = (this.productosPage - 1) * this.productosPageSize;
    const pagina = ordenados.slice(start, start + this.productosPageSize);
    const anterior = start > 0 ? ordenados[start - 1] : null;

    const filas: FilaInventario[] = [];
    let catActual: string | null = null;
    let subActual: string | null = null;
    pagina.forEach((prod, i) => {
      const categoria = this.getCategoriaNombre(prod);
      const sub = this.getSubcategoriaNombre(prod);
      const previo = i === 0 ? anterior : pagina[i - 1];
      if (categoria !== catActual) {
        catActual = categoria;
        subActual = null;
        filas.push({
          tipo: 'categoria',
          nombre: categoria,
          total: totalPorCategoria.get(categoria) ?? 0,
          continuacion: i === 0 && !!previo && this.getCategoriaNombre(previo) === categoria,
        });
      }
      if (sub && sub !== subActual) {
        subActual = sub;
        const clave = categoria + '›' + sub;
        filas.push({
          tipo: 'subcategoria',
          nombre: sub,
          total: totalPorSubcategoria.get(clave) ?? 0,
          continuacion: i === 0 && !!previo && this.getCategoriaNombre(previo) === categoria
            && this.getSubcategoriaNombre(previo) === sub,
        });
      }
      filas.push({ tipo: 'producto', prod });
    });
    return filas;
  }

  trackByFila(_: number, fila: FilaInventario): string {
    return fila.tipo === 'producto' ? 'p' + fila.prod.idProducto : fila.tipo + ':' + fila.nombre;
  }

  /** Pestañas de categoría con su cantidad (respetan la búsqueda escrita, no la pestaña elegida). */
  get pestanasCategoria(): { nombre: string; total: number }[] {
    const query = this.searchProducto.trim().toLowerCase();
    const conteo = new Map<string, number>();
    for (const p of this.productos) {
      if (query && !this.coincideBusqueda(p, query)) continue;
      const cat = this.getCategoriaNombre(p);
      conteo.set(cat, (conteo.get(cat) ?? 0) + 1);
    }
    return Array.from(conteo.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([nombre, total]) => ({ nombre, total }));
  }

  get totalPestanas(): number {
    return this.pestanasCategoria.reduce((s, c) => s + c.total, 0);
  }

  elegirCategoria(nombre: string): void {
    this.categoriaFiltro = nombre;
    this.productosPage = 1;
  }

  alBuscarProducto(): void {
    this.productosPage = 1;
  }

  /** Orden y conteos del inventario. Se recalcula solo cuando cambian los productos o los filtros. */
  private cacheInventario: {
    productos: any[]; categoria: string; busqueda: string;
    ordenados: any[]; totalPorCategoria: Map<string, number>; totalPorSubcategoria: Map<string, number>;
  } | null = null;

  private get inventarioOrdenado() {
    const c = this.cacheInventario;
    if (c && c.productos === this.productos && c.categoria === this.categoriaFiltro
        && c.busqueda === this.searchProducto) {
      return c;
    }
    const ordenados = [...this.filteredProductos].sort((a, b) =>
      this.getCategoriaNombre(a).localeCompare(this.getCategoriaNombre(b), 'es')
      || this.ordenSubcategoria(a) - this.ordenSubcategoria(b)
      || (this.getSubcategoriaNombre(a) ?? '').localeCompare(this.getSubcategoriaNombre(b) ?? '', 'es')
      || String(a.nombre ?? '').localeCompare(String(b.nombre ?? ''), 'es'));
    const totalPorCategoria = new Map<string, number>();
    const totalPorSubcategoria = new Map<string, number>();
    for (const p of ordenados) {
      const cat = this.getCategoriaNombre(p);
      totalPorCategoria.set(cat, (totalPorCategoria.get(cat) ?? 0) + 1);
      const sub = this.getSubcategoriaNombre(p);
      if (sub) {
        const clave = cat + '›' + sub;
        totalPorSubcategoria.set(clave, (totalPorSubcategoria.get(clave) ?? 0) + 1);
      }
    }
    this.cacheInventario = {
      productos: this.productos, categoria: this.categoriaFiltro, busqueda: this.searchProducto,
      ordenados, totalPorCategoria, totalPorSubcategoria,
    };
    return this.cacheInventario;
  }

  getSubcategoriaNombre(p: any): string | null {
    return p?.subcategoria?.nombre || null;
  }

  /** Orden configurado de la subcategoría; los productos sin subcategoría van al final de su categoría. */
  private ordenSubcategoria(p: any): number {
    if (!p?.subcategoria) return Number.MAX_SAFE_INTEGER;
    return typeof p.subcategoria.orden === 'number' ? p.subcategoria.orden : 0;
  }

  get totalProductosPages(): number { return Math.ceil(this.filteredProductos.length / this.productosPageSize) || 1; }
  nextProductosPage() { if (this.productosPage < this.totalProductosPages) this.productosPage++; }
  prevProductosPage() { if (this.productosPage > 1) this.productosPage--; }
  setProductosPage(p: number) { this.productosPage = Math.max(1, Math.min(p, this.totalProductosPages)); }

  get lotesPaginado(): any[] {
    const start = (this.lotesPage - 1) * this.lotesPageSize;
    return (this.reporteData?.lotesProximosVencer || []).slice(start, start + this.lotesPageSize);
  }
  get totalLotesPages(): number { return Math.ceil((this.reporteData?.lotesProximosVencer?.length || 0) / this.lotesPageSize) || 1; }
  nextLotesPage() { if (this.lotesPage < this.totalLotesPages) this.lotesPage++; }
  prevLotesPage() { if (this.lotesPage > 1) this.lotesPage--; }
  setLotesPage(p: number) { this.lotesPage = Math.max(1, Math.min(p, this.totalLotesPages)); }

  get ventaCruzadaPaginado(): any[] {
    const start = (this.ventaCruzadaPage - 1) * this.ventaCruzadaPageSize;
    return this.prediccionVentaCruzada.slice(start, start + this.ventaCruzadaPageSize);
  }
  get totalVentaCruzadaPages(): number { return Math.ceil(this.prediccionVentaCruzada.length / this.ventaCruzadaPageSize) || 1; }
  nextVentaCruzadaPage() { if (this.ventaCruzadaPage < this.totalVentaCruzadaPages) this.ventaCruzadaPage++; }
  prevVentaCruzadaPage() { if (this.ventaCruzadaPage > 1) this.ventaCruzadaPage--; }
  setVentaCruzadaPage(p: number) { this.ventaCruzadaPage = Math.max(1, Math.min(p, this.totalVentaCruzadaPages)); }

  // Descuentos (10 por página)
  get descuentosPaginado(): any[] {
    const start = (this.descuentosPage - 1) * this.descuentosPageSize;
    return this.sugerenciasDescuento.slice(start, start + this.descuentosPageSize);
  }
  get totalDescuentosPages(): number { return Math.ceil(this.sugerenciasDescuento.length / this.descuentosPageSize) || 1; }
  nextDescuentosPage() { if (this.descuentosPage < this.totalDescuentosPages) this.descuentosPage++; }
  prevDescuentosPage() { if (this.descuentosPage > 1) this.descuentosPage--; }
  setDescuentosPage(p: number) { this.descuentosPage = Math.max(1, Math.min(p, this.totalDescuentosPages)); }

  get clientesPaginado(): any[] {
    const start = (this.clientesPage - 1) * this.clientesPageSize;
    return (this.reporteData?.clientesTop || []).slice(start, start + this.clientesPageSize);
  }
  get totalClientesPages(): number { return Math.ceil((this.reporteData?.clientesTop?.length || 0) / this.clientesPageSize) || 1; }
  nextClientesPage() { if (this.clientesPage < this.totalClientesPages) this.clientesPage++; }
  prevClientesPage() { if (this.clientesPage > 1) this.clientesPage--; }
  setClientesPage(p: number) { this.clientesPage = Math.max(1, Math.min(p, this.totalClientesPages)); }

  // Alertas de inventario (poco stock + lotes por vencer, 10 por página)
  alertasPage = 1;
  alertasPageSize = 10;

  /** Lista unificada de alertas, en el mismo orden en que se mostraban antes. */
  get alertasInventario(): AlertaInventario[] {
    const alertas: AlertaInventario[] = [];
    for (const grupo of this.productosPorCategoria) {
      for (const prod of grupo.productos) {
        if (this.stockVendible(prod) < 60) {
          alertas.push({ tipo: 'stock', prod, categoria: grupo.categoria });
        }
      }
    }
    for (const lote of this.reporteData?.lotesProximosVencer || []) {
      alertas.push({ tipo: 'lote', lote });
    }
    return alertas;
  }
  get alertasPaginado(): AlertaInventario[] {
    const start = (this.alertasPage - 1) * this.alertasPageSize;
    return this.alertasInventario.slice(start, start + this.alertasPageSize);
  }
  get totalAlertasPages(): number { return Math.ceil(this.alertasInventario.length / this.alertasPageSize) || 1; }
  nextAlertasPage() { if (this.alertasPage < this.totalAlertasPages) this.alertasPage++; }
  prevAlertasPage() { if (this.alertasPage > 1) this.alertasPage--; }

  // ===== FIN PAGINACIÓN =====

  // Variables Reportes
  reporteData: any = null;
  cargandoReportes: boolean = false;


  mostrarTodosDescuentos: boolean = false;
  // Filtro calendario Top 10
  filtroMes: string = '';
  filtroDia: string = '';
  topProductosFiltrados: any[] | null = null;
  cargandoTopFiltrado: boolean = false;
  fechaFiltroLabel: string = 'Más vendidos en los últimos 30 días';

  chartPath = '';
  chartAreaPath = '';
  chartPoints: { x: number; y: number; date: string; value: number; showLabel?: boolean }[] = [];
  chartYLabels: { y: number; text: string }[] = [];
  selectedPoint: any = null;

  constructor(
    private adminService: AdminService,
    private router: Router,
    private route: ActivatedRoute,
    private authModalService: AuthModalService,
    private recetasService: RecetasService,
    private comboService: ComboService,
  ) { }

  ngOnInit(): void {
    if (!this.adminService.isAuthenticated() || !this.adminService.isAdmin()) {
      this.router.navigate(['/']);
      this.authModalService.open('login');
      return;
    }
    this.adminUser = this.adminService.getCurrentUser();
    this.cargarDatos();

    // Sincronizar tab desde la URL al inicializar o al navegar
    this.route.params.subscribe(params => {
      const tab = params['tab'];
      if (tab && ['resumen', 'ventas', 'inventario', 'reportes', 'predicciones', 'recetas', 'cupones'].includes(tab)) {
        this.activeTab = tab as any;
        if (tab === 'reportes') {
          this.cargarReportes();
        }
        if (tab === 'recetas') {
          this.cargarRecetasEnEspera();
        }
        if (tab === 'cupones') {
          this.cargarUsuarios();
        }
      } else {
        // Redirigir por defecto a resumen si el parámetro es vacío o inválido
        this.router.navigate(['/dashboard/admin/resumen']);
      }
    });
  }

  /** Stock que realmente se puede vender (físico menos reservas de carritos). */
  stockVendible(prod: any): number {
    if (!prod) return 0;
    if (prod.stockDisponible != null) return Math.max(0, Number(prod.stockDisponible));
    return Math.max(0, Number(prod.stock) || 0);
  }

  cargarDatos(): void {
    this.cargarSatisfaccion();
    this.cargarCombosActivos();
    this.cargarVencimientosLotes();
    this.adminService.getProductos().subscribe({
      next: (data: any[]) => {
        this.productos = data;
        this.bajoStockCount = this.productos.filter((p) => this.stockVendible(p) < 60).length;
        this.calcularPredicciones();
      },
      error: (err: any) => console.error(err),
    });

    this.cargarVentas();

    this.adminService.getStats().subscribe({
      next: (data: any[]) => {
        this.stats = data;
        this.generarGrafico();
      },
      error: (err: any) => console.error(err),
    });

    // Cargar predicciones
    this.adminService.getTopProductos('semana').subscribe({
      next: (data) => {
        this.topSemana = data;
        this.maxTopSemana = Math.max(...data.map((d) => d.cantidad), 1);
      },
    });

    this.adminService.getTopProductos('mes').subscribe({
      next: (data) => {
        this.topMes = data;
        this.maxTopMes = Math.max(...data.map((d) => d.cantidad), 1);
      },
    });

  }

  /**
   * Recarga la lista de ventas de la tabla (mismo endpoint de la carga inicial).
   * Se usa en la carga inicial y en el botón "Actualizar" junto al buscador.
   * No toca `searchCliente`, por lo que el filtro de búsqueda se mantiene intacto.
   */
  cargarVentas(): void {
    this.ventasCargando = true;
    this.adminService.getVentas().subscribe({
      next: (data: any[]) => {
        this.ventas = data;
        this.calcularMetricasVentas();
        this.calcularPredicciones();
        this.ventasCargando = false;
      },
      error: (err: any) => {
        console.error(err);
        this.ventasCargando = false;
      },
    });
  }



  isComboActivo(productoPrincipalId: number, productoAsociadoId: number): boolean {
    return this.combosActivos.some(c =>
      c.productoPrincipal.idProducto === productoPrincipalId &&
      c.productoAsociado.idProducto === productoAsociadoId
    );
  }

  /** Combo de "Venta Cruzada" que se está activando o desactivando (para deshabilitar su botón). */
  comboProcesando: string | null = null;

  private claveCombo(combo: any): string {
    return `${combo.productoPrincipal.idProducto}-${combo.productoAsociado.idProducto}`;
  }

  estaProcesandoCombo(combo: any): boolean {
    return this.comboProcesando === this.claveCombo(combo);
  }

  cargarVencimientosLotes(): void {
    this.adminService.getVencimientosLotes().subscribe({
      next: (lista) => {
        this.vencimientosLotes = new Map((lista || []).map((v: any) => [v.idProducto, v]));
        this.calcularPredicciones();
      },
      error: (err) => console.error('No se pudieron cargar los vencimientos por lote', err),
    });
  }

  cargarCombosActivos(): void {
    this.comboService.obtenerCombosActivos().subscribe({
      next: (lista) => (this.combosActivos = lista || []),
      error: (err) => console.error('No se pudieron cargar los combos activos', err),
    });
  }

  /**
   * Activa el combo sugerido (10% en el producto asociado al llevar los dos) y, si el admin confirma,
   * avisa por correo a todos los clientes activos que no se dieron de baja de las promociones.
   */
  activarCombo(combo: any): void {
    if (this.comboProcesando) return;
    const principalId = combo.productoPrincipal.idProducto;
    const asociadoId = combo.productoAsociado.idProducto;
    const descuento = 10;
    const descripcion = `10% de descuento en ${combo.productoAsociado.nombre} al llevar ${combo.productoPrincipal.nombre}.`;

    this.comboProcesando = this.claveCombo(combo);
    this.comboService.destinatarios().subscribe({
      next: ({ total }) => {
        const avisar = confirm(
          `Activar el combo "${combo.productoPrincipal.nombre} + ${combo.productoAsociado.nombre}" ` +
          `con 10% de descuento en ${combo.productoAsociado.nombre}.\n\n` +
          `¿Avisar por correo a ${total} cliente(s)?\n\n` +
          'Aceptar = activar y enviar el correo · Cancelar = activar sin enviar correo');
        this.comboService.activarCombo(principalId, asociadoId, descuento, descripcion, avisar).subscribe({
          next: (res) => {
            this.comboProcesando = null;
            this.mostrarNotificacion(res.mensaje);
            this.cargarCombosActivos();
          },
          error: (err) => {
            this.comboProcesando = null;
            this.mostrarNotificacion(err?.error?.error || 'No se pudo activar el combo.');
          },
        });
      },
      error: (err) => {
        this.comboProcesando = null;
        this.mostrarNotificacion(err?.error?.error || 'No se pudo consultar a los clientes.');
      },
    });
  }

  desactivarCombo(combo: any): void {
    if (this.comboProcesando) return;
    if (!confirm(`¿Desactivar el combo "${combo.productoPrincipal.nombre} + ${combo.productoAsociado.nombre}"? ` +
      'El descuento dejará de aplicarse en el carrito.')) return;
    this.comboProcesando = this.claveCombo(combo);
    this.comboService.desactivarCombo(combo.productoPrincipal.idProducto, combo.productoAsociado.idProducto).subscribe({
      next: () => {
        this.comboProcesando = null;
        this.mostrarNotificacion('Combo desactivado.');
        this.cargarCombosActivos();
      },
      error: (err) => {
        this.comboProcesando = null;
        this.mostrarNotificacion(err?.error?.error || 'No se pudo desactivar el combo.');
      },
    });
  }



  // Semáforo de Lotes Visual
  getVencimientoClass(fecha: string): string {
    if (!fecha) return '';
    const expDate = new Date(fecha);
    const today = new Date();
    const diffTime = expDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 0) return 'status-vencido';
    if (diffDays <= 180) return 'status-alerta';
    return 'status-seguro';
  }

  // ===== MÉTODOS OFERTA =====
  openOfertaModal(prod: any, sugerido?: number): void {
    this.productoEnOfertaModal = prod;
    this.precioOfertaInput = sugerido ? Number(sugerido.toFixed(2)) : 0;
  }

  closeOfertaModal(): void {
    this.productoEnOfertaModal = null;
    this.precioOfertaInput = 0;
  }

  guardarOferta(): void {
    if (!this.productoEnOfertaModal) return;
    const id = this.productoEnOfertaModal.idProducto;
    this.adminService.actualizarOferta(id, true, this.precioOfertaInput).subscribe({
      next: (actualizado: any) => {
        const idx = this.productos.findIndex((p: any) => p.idProducto === id);
        if (idx !== -1) {
          this.productos[idx] = actualizado;
        }
        this.mostrarNotificacion(`¡Oferta activada! ${this.productoEnOfertaModal.nombre} ahora está a S/. ${this.precioOfertaInput.toFixed(2)}`);
        this.closeOfertaModal();
      },
      error: (err: any) => {
        console.error(err);
        this.mostrarNotificacion('Error al guardar la oferta.');
      }
    });
  }

  quitarOferta(prod: any): void {
    this.adminService.actualizarOferta(prod.idProducto, false).subscribe({
      next: (actualizado: any) => {
        const idx = this.productos.findIndex((p: any) => p.idProducto === prod.idProducto);
        if (idx !== -1) {
          this.productos[idx] = actualizado;
        }
        this.mostrarNotificacion(`Oferta eliminada de ${prod.nombre}.`);
      },
      error: (err: any) => {
        console.error(err);
        this.mostrarNotificacion('Error al quitar la oferta.');
      }
    });
  }

  calcularMetricasVentas(): void {
    this.totalPedidos = this.ventas.length;
    this.totalVentas = this.ventas.reduce((acc, v) => acc + v.total, 0);
    this.ticketPromedio = this.totalPedidos > 0 ? this.totalVentas / this.totalPedidos : 0;
    this.calcularMetodosPago();
  }

  // ══════════ Métodos de pago (dona) ══════════
  /**
   * Agrupa las ventas ya cargadas por método de pago (mismos datos que las tarjetas de arriba).
   * Se excluyen los métodos nulos / sin registrar ("Otro / sin registrar"): los porcentajes,
   * los arcos de la dona y el total del centro se calculan únicamente sobre
   * Tarjeta, Yape, Plin y SIP, de modo que los % suman 100% y la dona queda cerrada.
   */
  calcularMetodosPago(): void {
    const defs = [
      { clave: 'TARJETA', etiqueta: 'Tarjeta', color: '#1a2a4a' },
      { clave: 'YAPE', etiqueta: 'Yape', color: '#7c3aed' },
      { clave: 'PLIN', etiqueta: 'Plin', color: '#06b6d4' },
      { clave: 'SIP', etiqueta: 'SIP', color: '#16a34a' },
    ];
    const acum: Record<string, { cantidad: number; monto: number }> = {};
    defs.forEach((d) => (acum[d.clave] = { cantidad: 0, monto: 0 }));

    for (const v of this.ventas) {
      const clave = String(v.metodoPago ?? '').toUpperCase();
      // Excluye nulos, vacíos y métodos fuera de la lista ("Otro / sin registrar")
      if (!acum[clave]) continue;
      acum[clave].cantidad += 1;
      acum[clave].monto += Number(v.total) || 0;
    }

    const totalCantidad = defs.reduce((a, d) => a + acum[d.clave].cantidad, 0);
    const totalMonto = defs.reduce((a, d) => a + acum[d.clave].monto, 0);
    this.metodosPago = defs
      .map((d) => ({
        ...d,
        cantidad: acum[d.clave].cantidad,
        monto: acum[d.clave].monto,
        pctCantidad: totalCantidad ? (acum[d.clave].cantidad / totalCantidad) * 100 : 0,
        pctMonto: totalMonto ? (acum[d.clave].monto / totalMonto) * 100 : 0,
      }))
      .filter((m) => m.cantidad > 0);
    this.actualizarDonut();
  }

  cambiarModoMetodoPago(modo: 'monto' | 'cantidad'): void {
    this.metodoPagoModo = modo;
    this.actualizarDonut();
  }

  private actualizarDonut(): void {
    const porMonto = this.metodoPagoModo === 'monto';
    const valorDe = (m: { cantidad: number; monto: number }) => (porMonto ? m.monto : m.cantidad);
    this.donutTotal = this.metodosPago.reduce((a, m) => a + valorDe(m), 0);

    let acumulado = 0;
    this.donutSegmentos = this.donutTotal === 0
      ? []
      : this.metodosPago
          .filter((m) => valorDe(m) > 0)
          .map((m) => {
            const largo = (valorDe(m) / this.donutTotal) * this.donutCircunferencia;
            const segmento = {
              clave: m.clave,
              color: m.color,
              dash: `${largo} ${this.donutCircunferencia - largo}`,
              offset: -acumulado,
              detalle: `${m.etiqueta}: ${m.cantidad} pedidos · S/. ${m.monto.toFixed(2)}`,
            };
            acumulado += largo;
            return segmento;
          });
  }

  // ══════════ Satisfacción del cliente ══════════
  cargarSatisfaccion(): void {
    this.adminService.getSatisfaccion().subscribe({
      next: (data: any) => {
        this.satisfaccion = data;
        this.satisfaccionCargando = false;
        this.satisfaccionError = false;
        this.prepararTendenciaSatisfaccion();
      },
      error: (err: any) => {
        console.error(err);
        this.satisfaccionCargando = false;
        this.satisfaccionError = true;
      },
    });
  }

  /** ¿La estrella n va "encendida" para el promedio actual? */
  estrellaLlena(n: number): boolean {
    return n <= Math.round(this.satisfaccion?.promedio ?? 0);
  }

  /** Repite la estrella n veces (para mostrar la calificación de un comentario). */
  estrellasTexto(n: number): string {
    return '★'.repeat(Math.max(0, Math.min(5, n)));
  }

  /** Convierte los promedios semanales en puntos y trazo para el mini gráfico de tendencia (escala de 1 a 5). */
  private prepararTendenciaSatisfaccion(): void {
    const semanas: any[] = this.satisfaccion?.tendencia ?? [];
    const ancho = 300, alto = 90, padX = 16, padTop = 10, padBottom = 8;
    const n = semanas.length;
    const paso = n > 1 ? (ancho - padX * 2) / (n - 1) : 0;
    const yDe = (prom: number) => padTop + (1 - (prom - 1) / 4) * (alto - padTop - padBottom);

    this.satTendenciaPuntos = semanas.map((s, i) => ({
      x: padX + i * paso,
      y: s.promedio == null ? 0 : yDe(Number(s.promedio)),
      promedio: s.promedio ?? null,
      cantidad: s.cantidad ?? 0,
      semana: s.semana,
    }));

    let trazo = '';
    let anteriorConDato = false;
    for (const p of this.satTendenciaPuntos) {
      if (p.promedio == null) { anteriorConDato = false; continue; }
      trazo += `${anteriorConDato ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
      anteriorConDato = true;
    }
    this.satTendenciaPath = trazo.trim();
  }

  generarGrafico(): void {
    if (this.stats.length === 0) return;
    const width = 400;
    const height = 140;
    const paddingLeft = 40;
    const paddingTop = 20;
    const bottomY = height + paddingTop;
    const maxVal = Math.max(...this.stats.map((s) => s.totalVentas), 10);
    const n = this.stats.length;

    this.chartPoints = this.stats.map((s, i) => {
      const x = n > 1 ? (i / (n - 1)) * width + paddingLeft : paddingLeft + width / 2;
      const y = bottomY - (s.totalVentas / maxVal) * height;
      const showLabel = i === 0 || i === n - 1 || (n > 5 && i === Math.floor(n / 2));
      return { x, y, date: s.fecha, value: s.totalVentas, showLabel };
    });

    this.chartYLabels = [
      { y: 24, text: `S/. ${maxVal.toFixed(0)}` },
      { y: 94, text: `S/. ${(maxVal / 2).toFixed(0)}` },
      { y: 164, text: 'S/. 0' }
    ];

    if (this.chartPoints.length > 0) {
      let pathString = `M ${this.chartPoints[0].x} ${this.chartPoints[0].y}`;
      let areaString = `M ${this.chartPoints[0].x} ${bottomY} L ${this.chartPoints[0].x} ${this.chartPoints[0].y}`;
      for (let i = 1; i < this.chartPoints.length; i++) {
        pathString += ` L ${this.chartPoints[i].x} ${this.chartPoints[i].y}`;
        areaString += ` L ${this.chartPoints[i].x} ${this.chartPoints[i].y}`;
      }
      areaString += ` L ${this.chartPoints[this.chartPoints.length - 1].x} ${bottomY} Z`;
      this.chartPath = pathString;
      this.chartAreaPath = areaString;
    }
  }

  get filteredVentas(): any[] {
    if (!this.searchCliente) return this.ventas;
    const query = this.searchCliente.toLowerCase();
    return this.ventas.filter(
      (v) =>
        v.usuario.nombre.toLowerCase().includes(query) ||
        v.usuario.apellido.toLowerCase().includes(query),
    );
  }

    getCategoriaNombre(p: any): string {
      return p?.categoria?.nombre || 'Sin categoría';
  }

  get categorias(): string[] {
    const set = new Set<string>();
    this.productos.forEach((p) => set.add(this.getCategoriaNombre(p)));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }

  get filteredProductos(): any[] {
    const query = this.searchProducto.trim().toLowerCase();
    return this.productos.filter((p) => {
      const coincideCategoria =
        !this.categoriaFiltro || this.getCategoriaNombre(p) === this.categoriaFiltro;
      return coincideCategoria && (!query || this.coincideBusqueda(p, query));
    });
  }

  /** Busca en nombre, descripción, subcategoría e ID ("35" o "#35"). */
  private coincideBusqueda(p: any, query: string): boolean {
    const id = query.startsWith('#') ? query.slice(1) : query;
    return String(p.nombre ?? '').toLowerCase().includes(query)
      || String(p.descripcion ?? '').toLowerCase().includes(query)
      || String(this.getSubcategoriaNombre(p) ?? '').toLowerCase().includes(query)
      || (id !== '' && String(p.idProducto) === id);
  }

  get productosPorCategoria(): { categoria: string; productos: any[] }[] {
    const grupos = new Map<string, any[]>();
    this.filteredProductos.forEach((p) => {
      const cat = this.getCategoriaNombre(p);
      if (!grupos.has(cat)) grupos.set(cat, []);
      grupos.get(cat)!.push(p);
    });
    return Array.from(grupos.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([categoria, productos]) => ({ categoria, productos }));
  }

  /** Drawer de navegación en móvil (≤ 768px). En escritorio no tiene efecto visual. */
  menuMovilAbierto = false;

  toggleMenuMovil(): void {
    this.menuMovilAbierto = !this.menuMovilAbierto;
  }

  cerrarMenuMovil(): void {
    this.menuMovilAbierto = false;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.cerrarMenuMovil();
  }

  setTab(tab: 'resumen' | 'ventas' | 'inventario' | 'reportes' | 'predicciones' | 'recetas' | 'cupones'): void {
    this.cerrarMenuMovil();
    this.activeTab = tab;
    this.router.navigate(['/dashboard/admin', tab]);
    if (tab === 'reportes') {
      this.cargarReportes();
    }
    if (tab === 'recetas') {
      this.cargarRecetasEnEspera();
    }
    if (tab === 'cupones') {
      this.cargarUsuarios();
    }
  }

  cargarReportes(): void {
  this.cargandoReportes = true;
  this.adminService.getReportes().subscribe({
    next: (data: any) => {
      this.reporteData = data;
      this.cargandoReportes = false;
    },
    error: (err: any) => {
      console.error('Error al cargar reportes:', err);
      this.cargandoReportes = false;
    }
  });
}

  /**
   * Recarga el listado de inventario (productos y stock) desde el backend.
   * No toca `categoriaFiltro` ni `searchProducto`: los filtros activos se conservan.
   */
  recargarInventario(): void {
    this.inventarioCargando = true;
    this.adminService.getProductos().subscribe({
      next: (data: any[]) => {
        this.productos = data;
        this.bajoStockCount = this.productos.filter((p) => p.stock < 60).length;
        this.calcularPredicciones();
        this.inventarioCargando = false;
      },
      error: (err: any) => {
        console.error(err);
        this.inventarioCargando = false;
      },
    });
  }

  /**
   * Recarga las alertas de inventario desde el backend: productos
   * (stock bajo → `bajoStockCount` y filas "Poco stock") y reportes
   * (lotes próximos a vencer → filas "Por vencer").
   */
  recargarAlertas(): void {
    this.alertasPage = 1;
    this.alertasCargando = true;
    let pendientes = 2;
    const terminar = () => {
      pendientes -= 1;
      if (pendientes <= 0) this.alertasCargando = false;
    };

    this.adminService.getProductos().subscribe({
      next: (data: any[]) => {
        this.productos = data;
        this.bajoStockCount = this.productos.filter((p) => p.stock < 60).length;
        this.calcularPredicciones();
        terminar();
      },
      error: (err: any) => {
        console.error(err);
        terminar();
      },
    });

    this.adminService.getReportes().subscribe({
      next: (data: any) => {
        this.reporteData = data;
        terminar();
      },
      error: (err: any) => {
        console.error('Error al cargar alertas:', err);
        terminar();
      },
    });
  }

  /**
   * Abre el modal de "Gestionar Lotes" buscando el producto por nombre.
   * Se usa desde las alertas de inventario, donde los lotes por vencer
   * llegan del backend únicamente con el nombre del producto.
   */
  openLotesModalPorNombre(nombre: string): void {
    const buscado = (nombre || '').trim().toLowerCase();
    if (!buscado) return;
    const prod = this.productos.find((p) => (p?.nombre || '').trim().toLowerCase() === buscado);
    if (prod) this.openLotesModal(prod);
  }


  // ── Filtro calendario Top 10 ─────────────────────────────────────────────

  onFiltroFechaChange(): void {
    // Si se seleccionó un día, el mes se sincroniza automáticamente
    if (this.filtroDia) {
      this.filtroMes = this.filtroDia.substring(0, 7); // YYYY-MM
    }
    this.aplicarFiltroFecha();
  }

  limpiarFiltroFecha(): void {
    this.filtroMes = '';
    this.filtroDia = '';
    this.topProductosFiltrados = null;
    this.fechaFiltroLabel = 'Más vendidos en los últimos 30 días';
  }

  private aplicarFiltroFecha(): void {
    if (!this.filtroMes && !this.filtroDia) {
      this.topProductosFiltrados = null;
      this.fechaFiltroLabel = 'Más vendidos en los últimos 30 días';
      return;
    }

    this.cargandoTopFiltrado = true;
    this.topProductosFiltrados = null;

    // Actualizar label descriptivo
    if (this.filtroDia) {
      const [y, m, d] = this.filtroDia.split('-');
      const fecha = new Date(+y, +m - 1, +d);
      this.fechaFiltroLabel = `Ventas del ${fecha.toLocaleDateString('es-PE', { day: '2-digit', month: 'long', year: 'numeric' })}`;
    } else {
      const [y, m] = this.filtroMes.split('-');
      const fecha = new Date(+y, +m - 1, 1);
      this.fechaFiltroLabel = `Más vendidos en ${fecha.toLocaleDateString('es-PE', { month: 'long', year: 'numeric' })}`;
    }

    this.adminService.getTopProductosFiltrados(this.filtroDia || null, this.filtroMes || null).subscribe({
      next: (data: any[]) => {
        this.topProductosFiltrados = data;
        this.cargandoTopFiltrado = false;
      },
      error: () => {
        this.topProductosFiltrados = [];
        this.cargandoTopFiltrado = false;
      }
    });
  }

  calcularPredicciones(): void {
    if (!this.productos || this.productos.length === 0) {
      return;
    }

    const hoy = new Date();
    const hace30Dias = new Date();
    hace30Dias.setDate(hoy.getDate() - 30);

    // Solo ventas reales: si todavía no hay, las predicciones quedan vacías (sin datos inventados).
    const activeVentas: any[] = this.ventas || [];

    // 1. Ventas por Producto en 30 días
    const ventasPorProducto = new Map<number, number>();
    activeVentas.forEach(venta => {
      const fechaVenta = fechaComoDate(venta.fecha);
      if (fechaVenta && fechaVenta >= hace30Dias) {
        venta.detalles?.forEach((det: any) => {
          const prodId = det.producto.idProducto;
          const cant = det.cantidad || 0;
          ventasPorProducto.set(prodId, (ventasPorProducto.get(prodId) || 0) + cant);
        });
      }
    });

    // ── PREDICCIÓN 1: QUIEBRE DE STOCK ──────────────────────────
    const tempQuiebre: any[] = [];
    const tempCompra: any[] = [];
    this.productos.forEach(prod => {
      const sales30d = ventasPorProducto.get(prod.idProducto) || 0;
      const stock = this.stockVendible(prod);
      const tcd = sales30d / 30.0; // Tasa de consumo diario

      if (stock === 0) {
        const item = {
          producto: prod,
          tasaConsumo: 0,
          diasRestantes: 0,
          fechaQuiebre: 'AGOTADO',
          alerta: 'CRÍTICA',
          colorProgreso: '#ef4444'
        };
        tempQuiebre.push(item);
        tempCompra.push({
          idProducto: prod.idProducto,
          nombre: prod.nombre,
          imgUrl: prod.imgUrl,
          stock: stock,
          ventas30d: sales30d,
          prioridad: 'CRÍTICA',
          cantidadSugerida: 50,
          motivo: 'Sin stock disponible actualmente.'
        });
      } else if (tcd > 0) {
        const dr = stock / tcd;
        if (dr <= 45) { // Alerta si se agota en 45 días o menos
          const fechaQ = new Date();
          fechaQ.setDate(hoy.getDate() + Math.round(dr));
          const alertaStr = dr <= 7 ? 'CRÍTICA' : (dr <= 15 ? 'ALTA' : 'MEDIA');
          const color = dr <= 7 ? '#ef4444' : (dr <= 15 ? '#f97316' : '#eab308');

          tempQuiebre.push({
            producto: prod,
            tasaConsumo: tcd,
            diasRestantes: Math.round(dr),
            fechaQuiebre: fechaQ.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }),
            alerta: alertaStr,
            colorProgreso: color
          });

          tempCompra.push({
            idProducto: prod.idProducto,
            nombre: prod.nombre,
            imgUrl: prod.imgUrl,
            stock: stock,
            ventas30d: sales30d,
            prioridad: alertaStr,
            cantidadSugerida: Math.max(Math.round(sales30d * 1.5), 10),
            motivo: `Consumo acelerado. Stock se agotará en ${Math.round(dr)} días.`
          });
        }
      } else if (stock < 15) {
        tempQuiebre.push({
          producto: prod,
          tasaConsumo: 0,
          diasRestantes: 99,
          fechaQuiebre: 'Indefinida',
          alerta: 'MEDIA',
          colorProgreso: '#eab308'
        });
        tempCompra.push({
          idProducto: prod.idProducto,
          nombre: prod.nombre,
          imgUrl: prod.imgUrl,
          stock: stock,
          ventas30d: sales30d,
          prioridad: 'MEDIA',
          cantidadSugerida: 30,
          motivo: 'Stock muy bajo (menos de 15 unidades).'
        });
      }
    });

    const prioOrder = { 'CRÍTICA': 0, 'ALTA': 1, 'MEDIA': 2 };
    this.prediccionQuiebreStock = tempQuiebre.sort((a, b) => a.diasRestantes - b.diasRestantes);
    this.sugerenciasCompra = tempCompra.sort((a, b) => prioOrder[a.prioridad as 'CRÍTICA' | 'ALTA' | 'MEDIA'] - prioOrder[b.prioridad as 'CRÍTICA' | 'ALTA' | 'MEDIA']);

    // ── PREDICCIÓN 2: DEMANDA ESTACIONAL ────────────────────────
    const tempEstacional: any[] = [];
    const mesActualNum = hoy.getMonth() + 1; // 1-12
    const estaciones = [
      { nombre: 'Verano (Ene - Mar)', meses: [1, 2, 3] },
      { nombre: 'Otoño (Abr - Jun)', meses: [4, 5, 6] },
      { nombre: 'Invierno (Jul - Set)', meses: [7, 8, 9] },
      { nombre: 'Primavera (Oct - Dic)', meses: [10, 11, 12] }
    ];
    const estacionActual = estaciones.find(e => e.meses.includes(mesActualNum)) || estaciones[2]; // Invierno por defecto

    this.productos.forEach(prod => {
      const nombreLower = prod.nombre.toLowerCase();
      let esEstacional = false;
      let incrementoDemanda = 0;
      let recomendacion = '';

      if (estacionActual.nombre.includes('Invierno') || estacionActual.nombre.includes('Otoño')) {
        if (nombreLower.includes('ibuprofeno') || nombreLower.includes('paracetamol') || nombreLower.includes('antigripal') || nombreLower.includes('resfrio') || nombreLower.includes('tabletas')) {
          esEstacional = true;
          incrementoDemanda = 45;
          recomendacion = 'Incrementar abastecimiento. El clima frío en Lima eleva casos de infecciones respiratorias.';
        }
      } else if (estacionActual.nombre.includes('Verano')) {
        if (nombreLower.includes('solar') || nombreLower.includes('bloqueador') || nombreLower.includes('suero') || nombreLower.includes('rehidratante')) {
          esEstacional = true;
          incrementoDemanda = 60;
          recomendacion = 'Elevar stock preventivo por altos niveles de radiación y calor en el sur del país.';
        }
      } else if (estacionActual.nombre.includes('Primavera')) {
        if (nombreLower.includes('cetirizina') || nombreLower.includes('loratadina') || nombreLower.includes('alergia')) {
          esEstacional = true;
          incrementoDemanda = 35;
          recomendacion = 'Aumentar existencias para responder a brotes de alergia primaveral por polinización.';
        }
      }

      if (esEstacional) {
        tempEstacional.push({
          producto: prod,
          estacion: estacionActual.nombre,
          incremento: incrementoDemanda,
          sugerenciaStock: Math.max(Math.round(this.stockVendible(prod) * (1 + incrementoDemanda / 100)), this.stockVendible(prod) + 15),
          recomendacion: recomendacion
        });
      }
    });

    this.prediccionDemandaEstacional = tempEstacional;

    // ── PREDICCIÓN 3: DEMANDA LOCALIZADA ──────────────────────
    const ventasPorDistritoYProducto = new Map<string, Map<number, number>>();
    const distritosCount = new Map<string, number>();

    activeVentas.forEach(venta => {
      const dir = (venta.direccionEnvio || '').trim();
      // Sin distrito reconocible (recojo o venta en tienda): la botica está en Independencia.
      let distritoDetectado = DISTRITO_POR_DEFECTO;

      // El formato de direccionEnvio es: "Bodega Nombre - Av. Calle 123, Distrito"
      // El distrito va siempre en el último segmento después de la última coma
      const partes = dir.split(',');
      const ultimaParteRaw = (partes[partes.length - 1] || '').trim().toLowerCase();

      const distritosList = [
        'miraflores', 'san isidro', 'santiago de surco', 'la molina',
        'san borja', 'jesús maría', 'lince', 'pueblo libre',
        'magdalena del mar', 'san miguel', 'barranco', 'chorrillos',
        'surquillo', 'los olivos', 'san martín de porres', 'comas',
        'independencia', 'san juan de lurigancho', 'santa anita', 'ate',
      ];

      // Buscar en la última parte (más preciso)
      for (const d of distritosList) {
        if (ultimaParteRaw.includes(d)) {
          distritoDetectado = d.split(' ').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
          break;
        }
      }

      // Fallback: buscar el distrito al final de toda la cadena
      if (distritoDetectado === DISTRITO_POR_DEFECTO) {
        const dirCompleto = dir.toLowerCase();
        for (const d of distritosList) {
          if (dirCompleto.endsWith(d) || dirCompleto.includes(`, ${d}`)) {
            distritoDetectado = d.split(' ').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            break;
          }
        }
      }

      distritosCount.set(distritoDetectado, (distritosCount.get(distritoDetectado) || 0) + 1);

      if (!ventasPorDistritoYProducto.has(distritoDetectado)) {
        ventasPorDistritoYProducto.set(distritoDetectado, new Map<number, number>());
      }
      const prodMap = ventasPorDistritoYProducto.get(distritoDetectado)!;

      venta.detalles?.forEach((det: any) => {
        const prodId = det.producto.idProducto;
        const cant = det.cantidad || 0;
        prodMap.set(prodId, (prodMap.get(prodId) || 0) + cant);
      });
    });

    const tempLocalizada: any[] = [];
    ventasPorDistritoYProducto.forEach((prodMap, distrito) => {
      let mejorProdId = -1;
      let maxCant = 0;
      prodMap.forEach((cant, id) => {
        if (cant > maxCant) {
          maxCant = cant;
          mejorProdId = id;
        }
      });

      const productoMejor = this.productos.find(p => p.idProducto === mejorProdId);
      if (productoMejor) {
        tempLocalizada.push({
          distrito: distrito,
          ventasTotales: distritosCount.get(distrito) || 0,
          productoEstrella: productoMejor,
          cantidadEstrella: maxCant,
          nivelDemanda: maxCant > 10 ? 'ALTA' : 'ESTABLE',
          colorNivel: maxCant > 10 ? '#ef4444' : '#ea580c'
        });
      }
    });

    this.prediccionDemandaLocalizada = tempLocalizada.sort((a, b) => b.ventasTotales - a.ventasTotales);

    // ── PREDICCIÓN 4: VENTA CRUZADA INTELIGENTE ─────────────────
    // Se cuentan PEDIDOS (no unidades): en cuántos pedidos aparece cada producto y cada par.
    const pedidosConProducto = new Map<number, number>();
    const paresFrecuentes = new Map<string, number>();
    activeVentas.forEach(venta => {
      const ids: number[] = Array.from(new Set<number>((venta.detalles || [])
        .map((d: any) => d?.producto?.idProducto)
        .filter((id: any) => id != null)));
      ids.forEach(id => pedidosConProducto.set(id, (pedidosConProducto.get(id) || 0) + 1));
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = ids[i] < ids[j] ? `${ids[i]}-${ids[j]}` : `${ids[j]}-${ids[i]}`;
          paresFrecuentes.set(key, (paresFrecuentes.get(key) || 0) + 1);
        }
      }
    });

    const tempCruzada: any[] = [];
    paresFrecuentes.forEach((veces, key) => {
      // Con menos co-compras no hay evidencia de que se compren juntos.
      if (veces < MIN_COCOMPRAS_COMBO) return;
      const [id1, id2] = key.split('-').map(Number);
      // El principal es el que más se vende; el descuento va en el asociado.
      const [idA, idB] = (pedidosConProducto.get(id1) || 0) >= (pedidosConProducto.get(id2) || 0) ? [id1, id2] : [id2, id1];
      const prodA = this.productos.find(p => p.idProducto === idA);
      const prodB = this.productos.find(p => p.idProducto === idB);
      if (!prodA || !prodB) return;
      // Confianza = de los pedidos que llevan A, cuántos llevan también B.
      const confianza = Math.round((veces / Math.max(1, pedidosConProducto.get(idA) || 0)) * 100);
      tempCruzada.push({
        productoPrincipal: prodA,
        productoAsociado: prodB,
        coincidencias: veces,
        probabilidad: Math.min(confianza, 100),
        sugerenciaPromo: `Combo Sugerido: 10% de descuento automático en ${prodB.nombre} al llevar ${prodA.nombre}.`
      });
    });
    this.prediccionVentaCruzada = tempCruzada.sort((a, b) =>
      b.coincidencias - a.coincidencias || b.probabilidad - a.probabilidad);

    // Descuentos FEFO / baja rotación. El vencimiento sale de los LOTES con stock (el que vence primero);
    // si un producto no tiene lotes registrados, se usa la fecha de caducidad del producto.
    const tempDescuento: any[] = [];
    const msDia = 24 * 60 * 60 * 1000;
    this.productos.forEach(prod => {
      const sales30d = ventasPorProducto.get(prod.idProducto) || 0;
      const stock = this.stockVendible(prod);
      const lotes = this.vencimientosLotes.get(prod.idProducto);
      let necesitaDescuento = false;
      let porcentajeDescuento = 0;
      let motivoDescuento = '';
      let vencido = false;

      const fechaCad = lotes ? lotes.proximoVencimiento : (prod.fechaCaducidad || prod.fecha_caducidad);
      let diasParaVencer = Number.POSITIVE_INFINITY;
      if (fechaCad) {
        const expDate = new Date(`${String(fechaCad).slice(0, 10)}T00:00:00`);
        const hoy0 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
        diasParaVencer = Math.round((expDate.getTime() - hoy0.getTime()) / msDia);
      }
      const mesesParaVencer = Math.floor(diasParaVencer / 30);
      const unidadesVencidas = lotes
        ? lotes.unidadesVencidas
        : (diasParaVencer < 0 ? Number(prod.stock) || 0 : 0);

      if (unidadesVencidas > 0) {
        // Ya vencido: no se descuenta, se retira del stock.
        necesitaDescuento = true;
        vencido = true;
        motivoDescuento = `${unidadesVencidas} u. vencidas: retirar del stock y no vender.`;
      } else if (diasParaVencer >= 0 && diasParaVencer <= 180 && stock > 0) {
        necesitaDescuento = true;
        porcentajeDescuento = 30;
        motivoDescuento = diasParaVencer < 30
          ? `Próximo a vencer en ${diasParaVencer} días (Lógica FEFO Liquidación).`
          : `Próximo a vencer en ${mesesParaVencer} meses (Lógica FEFO Liquidación).`;
      } else if (diasParaVencer > 180 && diasParaVencer <= 365 && stock > 10) {
        necesitaDescuento = true;
        porcentajeDescuento = 15;
        motivoDescuento = `Vence en ${mesesParaVencer} meses. Estimular salida de lote.`;
      } else if (this.ventas.length > 0 && sales30d === 0 && stock >= 40) {
        necesitaDescuento = true;
        porcentajeDescuento = stock >= 80 ? 20 : 10;
        motivoDescuento = `Baja rotación. Sin ventas en últimos 30 días con stock de ${stock} unidades.`;
      }

      if (necesitaDescuento) {
        tempDescuento.push({
          idProducto: prod.idProducto,
          nombre: prod.nombre,
          imgUrl: prod.imgUrl,
          stock: vencido ? unidadesVencidas : stock,
          ventas30d: sales30d,
          porcentajeSugerido: porcentajeDescuento,
          precioActual: prod.precioVenta,
          precioSugerido: prod.precioVenta * (1 - porcentajeDescuento / 100),
          motivo: motivoDescuento,
          vencido,
          producto: prod
        });
      }
    });
    // Primero los vencidos (hay que retirarlos), luego por descuento sugerido.
    this.sugerenciasDescuento = tempDescuento.sort((a, b) =>
      Number(b.vencido) - Number(a.vencido) || b.porcentajeSugerido - a.porcentajeSugerido);
  }
  mostrarNotificacion(msg: string): void {
    this.mensajeExito = msg;
    setTimeout(() => {
      this.mensajeExito = '';
    }, 4500);
  }
  showVentaDetails(venta: any): void {
    this.selectedVenta = venta;
  }
  closeVentaDetails(): void {
    this.selectedVenta = null;
  }

  hoverPoint(point: any): void {
    this.selectedPoint = point;
  }
  leavePoint(): void {
    this.selectedPoint = null;
  }

  openLotesModal(producto: any): void {
    this.selectedProductoLotes = producto;
    this.nuevoLote = { codigoLote: '', cantidadActual: 0, fechaVencimiento: '' };
    this.adminService.getLotes(producto.idProducto).subscribe({
      next: (lotes) => (this.lotesProductoActual = lotes),
      error: (err) => console.error('Error al cargar lotes', err),
    });
  }

  closeLotesModal(): void {
    this.selectedProductoLotes = null;
    // Recarga inventario (tabla) y alertas (stock bajo + lotes por vencer)
    this.cargarDatos();
    this.cargarReportes();
  }

  guardarLote(): void {
    if (
      this.nuevoLote.cantidadActual <= 0 ||
      !this.nuevoLote.codigoLote ||
      !this.nuevoLote.fechaVencimiento
    )
      return;
    this.loadingLotes = true;
    this.adminService.agregarLote(this.selectedProductoLotes.idProducto, this.nuevoLote).subscribe({
      next: (loteGuardado) => {
        this.lotesProductoActual.push(loteGuardado);
        this.nuevoLote = { codigoLote: '', cantidadActual: 0, fechaVencimiento: '' };
        this.loadingLotes = false;
        // Refresca la tabla de inventario y las alertas con el nuevo lote
        this.recargarInventario();
        this.cargarReportes();
      },
      error: (err) => {
        this.loadingLotes = false;
        alert('Error al guardar el lote');
      },
    });
  }

  eliminarLote(lote: any): void {
    const idParaEliminar = lote.idLote || lote.idlote;
    if (!idParaEliminar) return;

    if (confirm(`¿Estás seguro de que deseas eliminar el lote ${lote.codigoLote}?`)) {
      this.adminService.eliminarLote(idParaEliminar).subscribe({
        next: () => {
          this.lotesProductoActual = this.lotesProductoActual.filter(
            (l) => (l.idLote || l.idlote) !== idParaEliminar,
          );
          this.cargarDatos();
          this.cargarReportes();
        },
        error: (err) => {
          alert(`Error del servidor: ${err.status} - Revisa la consola`);
        },
      });
    }
  }

  logout(): void {
    this.adminService.logout();
    this.router.navigate(['/']);
    this.authModalService.open('login');
  }

  // =========================================================================
  // REPORTES: 4 PDFs individuales para cada reporte
  // =========================================================================
  private _imprimirPDF(nombreArchivo: string, html: string): void {
    if (typeof window === 'undefined') return;
    const tituloOrig = document.title;
    document.title = nombreArchivo;
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc) return;
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      document.title = tituloOrig;
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 400);
  }

  /**
   * Shell HTML para los 4 reportes administrativos.
   * Paleta BoticaAnita: #1a1c28 oscuro + #ea580c naranja + cajas gris claro.
   */
  private _pdfShell(tipoDoc: string, numeroDoc: string, operador: string, fecha: string, contenido: string): string {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700;800&display=swap');
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', sans-serif; color: #1a1c28; background: #ffffff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .pdf-header { background-color: #1a1c28; padding: 22px 32px 18px;
    display: flex; justify-content: space-between; align-items: flex-start; }
  .brand-name { font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px; }
  .brand-name span { color: #ea580c; }
  .brand-tagline { font-size: 10px; color: #94a3b8; margin-top: 4px; }
  .doc-type-label { font-size: 11px; font-weight: 700; color: #ea580c;
    text-transform: uppercase; letter-spacing: 1.5px; text-align: right; margin-bottom: 4px; }
  .doc-number { font-size: 20px; font-weight: 800; color: #ffffff; text-align: right; }
  .pdf-body { padding: 28px 32px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0;
    border: 1px solid #e2e8f0; border-radius: 4px; overflow: hidden; margin-bottom: 24px; }
  .info-cell { padding: 14px 18px; background: #f8fafc;
    border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; }
  .info-label { font-size: 9px; font-weight: 700; color: #64748b;
    text-transform: uppercase; letter-spacing: 1px; margin-bottom: 6px; }
  .info-value { font-size: 13px; font-weight: 700; color: #1a1c28; }
  .info-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px; }
  thead tr { background-color: #1a1c28; }
  th { padding: 11px 14px; color: #ffffff; font-weight: 700; font-size: 10px;
    text-transform: uppercase; letter-spacing: 0.8px; text-align: left; }
  td { padding: 11px 14px; border-bottom: 1px solid #e2e8f0; color: #334155; }
  tbody tr:nth-child(even) { background-color: #f8fafc; }
  tbody tr:last-child td { border-bottom: none; }
  .td-right { text-align: right; } .td-center { text-align: center; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 20px;
    font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
  .badge-red { background: #fef2f2; color: #dc2626; }
  .badge-yellow { background: #fffbeb; color: #d97706; }
  .badge-green { background: #f0fdf4; color: #16a34a; }
  .total-box { background: #1a1c28; border-radius: 4px; padding: 14px 22px;
    display: flex; justify-content: space-between; align-items: center; margin-top: 8px; }
  .total-label { color: #ffffff; font-weight: 700; font-size: 13px; text-transform: uppercase; }
  .total-value { color: #ea580c; font-weight: 800; font-size: 18px; }
  .highlight-note { border-left: 4px solid #ea580c; background: #fff7ed;
    padding: 10px 16px; font-size: 11px; color: #7c3a00; margin-bottom: 20px; border-radius: 0 4px 4px 0; }
  .pdf-footer { border-top: 1px solid #e2e8f0; padding: 14px 32px;
    text-align: center; font-size: 9px; color: #94a3b8; margin-top: 32px; }
</style>
</head><body>
  <div class="pdf-header">
    <div>
      <div class="brand-name">Botica<span>Anita</span></div>
      <div class="brand-tagline">Expertos en salud digital | 0800-000-000 | www.boticaanita.pe</div>
    </div>
    <div>
      <div class="doc-type-label">${tipoDoc}</div>
      <div class="doc-number">${numeroDoc}</div>
    </div>
  </div>
  <div class="pdf-body">
    <div class="info-grid">
      <div class="info-cell">
        <div class="info-label">Generado por</div>
        <div class="info-value">${operador}</div>
        <div class="info-sub">Administrador del sistema</div>
      </div>
      <div class="info-cell" style="border-right:none;">
        <div class="info-label">Fecha de Emisión</div>
        <div class="info-value">${fecha}</div>
        <div class="info-sub">Datos en tiempo real</div>
      </div>
    </div>
    ${contenido}
  </div>
  <div class="pdf-footer">
    BoticaAnita &ndash; Sistema de Gestión Farmacéutica &nbsp;|&nbsp; Documento interno confidencial &nbsp;|&nbsp; No válido como comprobante fiscal
  </div>
</body></html>`;
  }

  // ── PDF 1: Ventas por Período ─────────────────────────────────────────────
  descargarReporteVentas(): void {
    if (!this.reporteData) return;
    const d = this.reporteData.ventasPeriodo;
    const fmt = (v: any) => `S/ ${Number(v || 0).toFixed(2)}`;
    const fecha = new Date().toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const totalGeneral = Number(d?.anio?.total || 0);
    const contenido = `
      <div class="info-grid" style="margin-bottom:20px;">
        <div class="info-cell">
          <div class="info-label">Período Semana (7 días)</div>
          <div class="info-value" style="color:#ea580c;font-size:18px;">${fmt(d?.semana?.total)}</div>
          <div class="info-sub">${d?.semana?.numeroPedidos ?? 0} pedidos registrados</div>
        </div>
        <div class="info-cell" style="border-right:none;">
          <div class="info-label">Período Mes (30 días)</div>
          <div class="info-value" style="color:#ea580c;font-size:18px;">${fmt(d?.mes?.total)}</div>
          <div class="info-sub">${d?.mes?.numeroPedidos ?? 0} pedidos registrados</div>
        </div>
      </div>
      <table>
        <thead><tr>
          <th>Período de Análisis</th>
          <th class="td-center">N° de Pedidos</th>
          <th class="td-right">Total Recaudado</th>
          <th class="td-right">Ticket Promedio</th>
        </tr></thead>
        <tbody>
          <tr><td><strong>Últimos 7 días</strong></td><td class="td-center">${d?.semana?.numeroPedidos ?? 0}</td>
            <td class="td-right" style="font-weight:700;">${fmt(d?.semana?.total)}</td>
            <td class="td-right">${fmt(Number(d?.semana?.total || 0) / Math.max(d?.semana?.numeroPedidos || 1, 1))}</td></tr>
          <tr><td><strong>Últimos 30 días</strong></td><td class="td-center">${d?.mes?.numeroPedidos ?? 0}</td>
            <td class="td-right" style="font-weight:700;">${fmt(d?.mes?.total)}</td>
            <td class="td-right">${fmt(Number(d?.mes?.total || 0) / Math.max(d?.mes?.numeroPedidos || 1, 1))}</td></tr>
          <tr><td><strong>Últimos 12 meses</strong></td><td class="td-center">${d?.anio?.numeroPedidos ?? 0}</td>
            <td class="td-right" style="font-weight:700;">${fmt(d?.anio?.total)}</td>
            <td class="td-right">${fmt(Number(d?.anio?.total || 0) / Math.max(d?.anio?.numeroPedidos || 1, 1))}</td></tr>
        </tbody>
      </table>
      <div class="total-box">
        <span class="total-label">Total Acumulado (12 meses):</span>
        <span class="total-value">${fmt(totalGeneral)}</span>
      </div>`;
    this._imprimirPDF('REPORTE_VENTAS_BOTICAANITA',
      this._pdfShell('Reporte de Ventas por Período', 'R-VEN-001', this.adminUser?.nombre || 'Administrador', fecha, contenido));
  }

  // ── PDF 2: Top 10 Productos ───────────────────────────────────────────────
  descargarReporteTopProductos(): void {
    if (!this.reporteData) return;
    const items = this.topProductosFiltrados !== null ? this.topProductosFiltrados : (this.reporteData.topProductos || []);
    const label = this.topProductosFiltrados !== null ? this.fechaFiltroLabel : 'últimos 30 días';
    const labelTotal = this.topProductosFiltrados !== null ? this.fechaFiltroLabel.replace('Más vendidos en ', '').replace('Ventas del ', '') : '30 días';

    const fecha = new Date().toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const totalUnidades = items.reduce((s: number, p: any) => s + (p.cantidadVendida || 0), 0);
    const totalIngresos = items.reduce((s: number, p: any) => s + Number(p.ingresoGenerado || 0), 0);

    let tablaContenido = '';
    if (items.length === 0) {
      tablaContenido = `
        <div style="padding:24px;text-align:center;color:#475569;font-weight:700;font-size:13px;background:#f8fafc;border-radius:4px;border:1px solid #cbd5e1;margin-bottom:20px;">
          Ese día no se realizaron ventas.
        </div>`;
    } else {
      const filas = items.map((item: any, i: number) => `
        <tr>
          <td class="td-center" style="font-weight:800;color:#ea580c;font-size:15px;">${i + 1}</td>
          <td><strong>${item.nombre}</strong></td>
          <td class="td-center" style="font-weight:700;">${item.cantidadVendida} u.</td>
          <td class="td-right" style="font-weight:700;">S/ ${Number(item.ingresoGenerado || 0).toFixed(2)}</td>
        </tr>`).join('');

      tablaContenido = `
        <table>
          <thead><tr>
            <th class="td-center" style="width:8%">Rank</th>
            <th style="width:52%">Producto / Medicamento</th>
            <th class="td-center" style="width:20%">Unidades Vendidas</th>
            <th class="td-right" style="width:20%">Ingreso Generado</th>
          </tr></thead>
          <tbody>${filas}</tbody>
        </table>
        <div class="total-box">
          <span class="total-label">Total general (${labelTotal}): ${totalUnidades} unidades</span>
          <span class="total-value">S/ ${totalIngresos.toFixed(2)}</span>
        </div>`;
    }

    const contenido = `
      <div class="highlight-note">Período analizado: <strong>${label}</strong> &mdash; Basado en unidades vendidas registradas en el sistema.</div>
      ${tablaContenido}`;

    this._imprimirPDF('TOP_PRODUCTOS_BOTICAANITA',
      this._pdfShell('Top 10 Productos Más Vendidos', 'R-PROD-001', this.adminUser?.nombre || 'Administrador', fecha, contenido));
  }

  // ── PDF 3: Lotes por Vencer ───────────────────────────────────────────────
  descargarReporteLotes(): void {
    if (!this.reporteData) return;
    const fecha = new Date().toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const lotes = this.reporteData.lotesProximosVencer || [];
    const criticos = lotes.filter((l: any) => l.nivelAlerta === 'CRÍTICO').length;
    const altos = lotes.filter((l: any) => l.nivelAlerta === 'ALTO').length;
    const filas = lotes.map((l: any) => {
      const bc = l.nivelAlerta === 'CRÍTICO' ? 'badge-red' : l.nivelAlerta === 'ALTO' ? 'badge-yellow' : 'badge-green';
      const dc = l.diasRestantes <= 30 ? '#dc2626' : l.diasRestantes <= 90 ? '#d97706' : '#16a34a';
      return `<tr>
        <td style="font-family:monospace;font-size:10px;color:#64748b;">${l.codigoLote}</td>
        <td><strong>${l.producto}</strong></td>
        <td class="td-center" style="font-weight:700;">${l.stock}</td>
        <td class="td-center">${l.fechaVencimiento}</td>
        <td class="td-center" style="font-weight:800;color:${dc};">${l.diasRestantes} días</td>
        <td class="td-center"><span class="badge ${bc}">${l.nivelAlerta}</span></td></tr>`;
    }).join('');
    const sinLotes = `<div style="padding:24px;text-align:center;color:#16a34a;font-weight:700;font-size:13px;background:#f0fdf4;border-radius:4px;border:1px solid #bbf7d0;">
      ✓ No hay lotes con vencimiento próximo en los siguientes 6 meses.</div>`;
    const contenido = `
      <div class="info-grid" style="margin-bottom:20px;">
        <div class="info-cell">
          <div class="info-label">Alerta Crítica (≤ 30 días)</div>
          <div class="info-value" style="color:#dc2626;font-size:22px;">${criticos}</div>
          <div class="info-sub">lotes requieren acción inmediata</div>
        </div>
        <div class="info-cell" style="border-right:none;">
          <div class="info-label">Alerta Alta (31–90 días)</div>
          <div class="info-value" style="color:#d97706;font-size:22px;">${altos}</div>
          <div class="info-sub">lotes en monitoreo activo</div>
        </div>
      </div>
      ${lotes.length ? `<table>
        <thead><tr>
          <th style="width:16%">Código Lote</th><th style="width:32%">Producto</th>
          <th class="td-center" style="width:10%">Stock</th>
          <th class="td-center" style="width:16%">Vencimiento</th>
          <th class="td-center" style="width:14%">Días Restantes</th>
          <th class="td-center" style="width:12%">Nivel Alerta</th>
        </tr></thead>
        <tbody>${filas}</tbody>
      </table>` : sinLotes}`;
    this._imprimirPDF('LOTES_VENCER_BOTICAANITA',
      this._pdfShell('Lotes Próximos a Vencer', 'R-INV-001', this.adminUser?.nombre || 'Administrador', fecha, contenido));
  }

  // ── PDF 4: Top 10 Clientes ─────────────────────────────────────────────────
  descargarReporteClientes(): void {
    if (!this.reporteData) return;
    const fecha = new Date().toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const clientes = (this.reporteData.clientesTop || []).slice(0, 10);
    const medallas = ['🥇', '🥈', '🥉'];
    const totalGlobal = clientes.reduce((s: number, c: any) => s + Number(c.totalGastado || 0), 0);
    const filas = clientes.map((c: any, i: number) => `
      <tr>
        <td class="td-center" style="font-size:16px;">${medallas[i] || (i + 1)}</td>
        <td><strong>${c.nombre}</strong></td>
        <td style="font-size:10px;color:#64748b;">${c.email}</td>
        <td class="td-center" style="font-weight:700;">${c.numeroPedidos}</td>
        <td class="td-right" style="font-weight:800;color:#ea580c;font-size:13px;">S/ ${Number(c.totalGastado || 0).toFixed(2)}</td>
        <td class="td-right" style="color:#64748b;">S/ ${Number((c.totalGastado || 0) / Math.max(c.numeroPedidos || 1, 1)).toFixed(2)}</td>
      </tr>`).join('');
    const contenido = `
      <div class="highlight-note">Clasificación basada en el <strong>gasto histórico acumulado</strong> de todos los pedidos registrados en el sistema.</div>
      <table>
        <thead><tr>
          <th class="td-center" style="width:8%">#</th>
          <th style="width:26%">Cliente</th>
          <th style="width:28%">Correo Electrónico</th>
          <th class="td-center" style="width:12%">Pedidos</th>
          <th class="td-right" style="width:14%">Gasto Total</th>
          <th class="td-right" style="width:14%">Ticket Prom.</th>
        </tr></thead>
        <tbody>${filas}</tbody>
      </table>
      <div class="total-box">
        <span class="total-label">Gasto combinado Top 5 clientes:</span>
        <span class="total-value">S/ ${totalGlobal.toFixed(2)}</span>
      </div>`;
    this._imprimirPDF('CLIENTES_TOP_BOTICAANITA',
      this._pdfShell('Top 5 Clientes por Gasto Total', 'R-CLI-001', this.adminUser?.nombre || 'Administrador', fecha, contenido));
  }




  descargarReporte(tipo: 'semana' | 'mes'): void {
    if (typeof window === 'undefined') return;

    // Guardar el título original de la pestaña para restaurarlo luego
    const tituloOriginalPestana = document.title;

    // Definir el nombre exacto con el que se guardará el archivo PDF
    const nombreArchivoPDF =
      tipo === 'semana' ? 'REPORTE_SEMANAL_BOTICAANITA' : 'REPORTE_MENSUAL_BOTICAANITA';

    // Cambiar temporalmente el título del documento principal (Chrome usa esto para nombrar el archivo descargado)
    document.title = nombreArchivoPDF;

    const tituloReporte =
      tipo === 'semana' ? 'REPORTE SEMANAL DE ROTACIÓN' : 'REPORTE MENSUAL DE ROTACIÓN';
    const subtitulo =
      tipo === 'semana'
        ? 'Productos con mayor salida en los últimos 7 días.'
        : 'Consolidado de ventas a 30 días para abastecimiento de laboratorios.';
    const datosReporte = tipo === 'semana' ? this.topSemana : this.topMes;

    const fechaActual = new Date().toLocaleDateString('es-PE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    let filasHtml = '';
    datosReporte.forEach((item, index) => {
      filasHtml += `
        <tr>
          <td class="center" style="font-weight: 600; color: #64748b;"># ${index + 1}</td>
          <td class="bold" style="color: #1a1c28;">${item.nombre}</td>
          <td class="center"><span class="highlight">${item.cantidad} unidades</span></td>
        </tr>
      `;
    });

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(`
      <html>
        <head>
          <title>${nombreArchivoPDF}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap');
            @page { size: A4; margin: 0; }
            * { box-sizing: border-box; }
            body { 
              font-family: 'Inter', sans-serif; color: #1a1c28; margin: 0; padding: 0;
              -webkit-print-color-adjust: exact; print-color-adjust: exact;
            }
            .page-container {
              width: 210mm; min-height: 297mm; padding: 20mm; margin: 0 auto;
              position: relative; background-color: #ffffff;
            }
            .top-border-bar { height: 6px; background-color: #1a1c28; width: 100%; margin-bottom: 25px; }
            .header-pdf { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #ea580c; padding-bottom: 15px; margin-bottom: 30px; }
            .logo-brand { font-size: 24px; font-weight: 800; color: #ffffff; margin: 0; }
            .logo-brand span { color: #ea580c; }
            .meta-info { text-align: right; font-size: 11px; color: #64748b; line-height: 1.5; }
            h1 { font-size: 18px; color: #1a1c28; margin: 0 0 5px 0; text-transform: uppercase; letter-spacing: 0.5px; }
            .sub-h1 { font-size: 12px; color: #64748b; margin-bottom: 25px; }
            .summary-box { background: #f8fafc; border-left: 4px solid #00f2fe; padding: 15px 20px; margin-bottom: 30px; font-size: 12px; line-height: 1.6; color: #475569; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th { background: #1a1c28; color: #ffffff; font-weight: 600; font-size: 11px; text-transform: uppercase; padding: 12px 15px; text-align: left; }
            td { padding: 14px 15px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
            tr:nth-child(even) { background: #f8fafc; }
            .bold { font-weight: 600; }
            .center { text-align: center; }
            .highlight { color: #0ea5e9; font-weight: 700; }
            .footer-pdf { position: absolute; bottom: 30px; left: 20mm; right: 20mm; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 15px; }
          </style>
        </head>
        <body>
          <div class="page-container">
            <div style="background:#1a1c28;margin:-20mm -20mm 25px;padding:22px 20mm 18px;display:flex;justify-content:space-between;align-items:flex-start;">
              <div>
                <div class="logo-brand">Botica<span>Anita</span></div>
                <div style="font-size:10px;color:#94a3b8;margin-top:4px;">Expertos en salud digital | 0800-000-000 | www.boticaanita.pe</div>
              </div>
              <div style="text-align:right;">
                <div style="font-size:11px;font-weight:700;color:#ea580c;text-transform:uppercase;letter-spacing:1.5px;">${tituloReporte}</div>
                <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Emisión: ${fechaActual} | Op: ${this.adminUser?.nombre || 'Admin'}</div>
              </div>
            </div>
            <h1 style="display:none;">${tituloReporte}</h1>
            <div class="sub-h1">${subtitulo}</div>
            <div class="summary-box">
              <strong>Análisis de Demanda Farmacéutica:</strong><br>
              La siguiente tabla enumera los productos de mayor rotación dentro del ciclo evaluado. Se recomienda utilizar esta información métrica para optimizar el reabastecimiento (algoritmo FEFO) y mitigar quiebres de stock.
            </div>
            <table>
              <thead>
                <tr>
                  <th style="width: 15%; text-align: center;">Ranking</th>
                  <th style="width: 60%;">Producto / Medicamento</th>
                  <th style="width: 25%; text-align: center;">Volumen de Salida</th>
                </tr>
              </thead>
              <tbody>${filasHtml}</tbody>
            </table>
            <div class="footer-pdf">
              BoticaAnita - Sistema de Inteligencia de Negocios y Predicción de Demanda.<br>Documento interno estrictamente confidencial.
            </div>
          </div>
        </body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();

      // Restaurar el título original de la pestaña inmediatamente después de abrir la ventana de impresión
      document.title = tituloOriginalPestana;

      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 1000);
    }, 400);
  }
  // =========================================================================
  // RECETAS MÉDICAS
  // =========================================================================
  cargarRecetasEnEspera(): void {
    this.cargandoRecetas = true;
    this.recetasService.getRecetasEnEspera().subscribe({
      next: (data: RecetaMedica[]) => {
        this.recetas = data;
        this.cargandoRecetas = false;
      },
      error: (err: any) => {
        console.error('Error al cargar recetas en espera:', err);
        this.cargandoRecetas = false;
      }
    });
  }

  aprobarReceta(id: string | number | undefined): void {
    if (!id) return;
    this.recetasService.actualizarEstadoReceta(id.toString(), 'aprobada').subscribe({
      next: () => {
        this.mostrarNotificacion('Receta aprobada correctamente.');
        this.cargarRecetasEnEspera();
      },
      error: (err: any) => {
        console.error('Error al aprobar receta:', err);
        alert('No se pudo aprobar la receta. Intente nuevamente.');
      }
    });
  }

  abrirRechazoReceta(receta: RecetaMedica): void {
    this.recetaParaRechazar = receta;
    this.motivoRechazo = '';
  }

  cerrarRechazoReceta(): void {
    this.recetaParaRechazar = null;
    this.motivoRechazo = '';
  }

  confirmarRechazoReceta(): void {
    const id = this.recetaParaRechazar?.id || this.recetaParaRechazar?.idReceta;
    if (!id || !this.motivoRechazo.trim()) return;

    this.recetasService.actualizarEstadoReceta(id.toString(), 'rechazada', this.motivoRechazo).subscribe({
      next: () => {
        this.mostrarNotificacion('Receta rechazada.');
        this.cerrarRechazoReceta();
        this.cargarRecetasEnEspera();
      },
      error: (err: any) => {
        console.error('Error al rechazar receta:', err);
        alert('No se pudo rechazar la receta. Intente nuevamente.');
      }
    });
  }

  // =========================================================================
  // CAMPAÑA DE CUPONES
  // =========================================================================
  cargarUsuarios(): void {
    this.cargandoUsuarios = true;
    this.adminService.getUsuarios().subscribe({
      next: (users) => {
        this.usuarios = users;
        this.cargandoUsuarios = false;
      },
      error: (err) => {
        console.error('Error al cargar usuarios', err);
        this.cargandoUsuarios = false;
      }
    });
  }

  seleccionarUsuarioParaCupon(user: any): void {
    this.usuarioSeleccionadoParaCupon = user;
    this.cuponForm.idUsuario = user.id;
    this.cuponForm.tipoEnvio = 'SELECCIONADO';
  }

  lanzarCampanaCupones(): void {
    if (this.cuponForm.valorDescuento <= 0 || this.cuponForm.valorDescuento > 100) {
      alert('El valor del descuento debe estar entre 1 y 100%');
      return;
    }
    if (this.cuponForm.tipoEnvio === 'SELECCIONADO' && !this.cuponForm.idUsuario) {
      alert('Debe seleccionar un usuario para el envío individual');
      return;
    }

    this.enviandoCupon = true;
    this.adminService.lanzarCupon(this.cuponForm).subscribe({
      next: (res: any) => {
        this.enviandoCupon = false;
        this.mostrarNotificacion(`¡Campaña lanzada! Se enviaron ${res.cuponesEmitidos} cupones.`);
        this.cuponForm = {
          nombrePromocion: '',
          valorDescuento: 10,
          descripcion: '',
          diasVigencia: 15,
          tipoEnvio: 'TODOS',
          idUsuario: null
        };
        this.usuarioSeleccionadoParaCupon = null;
      },
      error: (err) => {
        console.error(err);
        this.enviandoCupon = false;
        this.mostrarNotificacion('Error al lanzar la campaña de cupones');
      }
    });
  }

  /** Fecha de una venta como Date (el backend la guarda en UTC). */
  fechaVenta(venta: any): Date | null {
    return fechaComoDate(venta?.fecha);
  }

  
}

