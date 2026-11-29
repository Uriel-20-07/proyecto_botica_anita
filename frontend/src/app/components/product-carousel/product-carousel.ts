import { Component, OnInit, ChangeDetectorRef, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CatalogoService, ProductoApi, CategoriaApi } from '../../services/catalogo.service';
import { CartService } from '../../services/cart.service';
import { ToastService } from '../../services/toast.service';
import { environment } from '../../../environments/environment';

interface ProductoVista {
  id: number;
  nombre: string;
  descripcion: string;
  precio: number;          // precio final con descuento por caducidad
  precioOriginal: number;  // precio de venta normal (precioVenta)
  descuentoPct: number;    // porcentaje de descuento calculado por fecha de caducidad
  categoriaNombre: string;
  imagen: string;
  requiereReceta?: boolean;
  agotado?: boolean;
}

@Component({
  selector: 'app-product-carousel',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './product-carousel.html',
  styleUrls: ['../../pages/catalogo/catalogo.css', './product-carousel.css']
})
export class ProductCarouselComponent implements OnInit {
  // Flag para mostrar/ocultar todo el flujo de recetas (ver environment.mostrarRecetas)
  readonly mostrarRecetas = environment.mostrarRecetas ?? false;
  productos: ProductoVista[] = [];
  categorias: CategoriaApi[] = [];

  /** Control de carga: true mientras el backend responde, false al finalizar (exitoso o error) */
  cargando = true;

  /** Índice del slide activo (0-based) */
  slideActual = 0;

  /**
   * Productos por slide: 4 en tablet/escritorio (una fila de 4) y 2 en móvil (una fila de 2).
   * Así cada flecha avanza una sola fila y el cambio se ve limpio.
   */
  productosPorSlide = this.calcularPorSlide();

  private calcularPorSlide(): number {
    return typeof window !== 'undefined' && window.innerWidth < 768 ? 2 : 4;
  }

  @HostListener('window:resize')
  onResize(): void {
    const porSlide = this.calcularPorSlide();
    if (porSlide === this.productosPorSlide) return;
    // Se conserva el primer producto visible al cambiar de tamaño
    const primero = this.slideActual * this.productosPorSlide;
    this.productosPorSlide = porSlide;
    this.slideActual = Math.min(Math.floor(primero / porSlide), Math.max(0, this.totalSlides - 1));
  }

  /** Número total de categorías para validación */
  totalCategorias = 0;

  /** Si hay animación en curso, bloquea clicks rápidos */
  animando = false;

  private readonly imagenPorCategoria: Record<string, string> = {
    medicamentos: 'assets/img/producto1.png',
    'cuidado personal': 'assets/img/producto2.png',
    belleza: 'assets/img/producto3.png',
    bebé: 'assets/img/producto4.png',
    'vitaminas / suplementos': 'assets/img/producto1.png',
    'equipo médicos': 'assets/img/producto2.png',
    'equipos médicos': 'assets/img/producto2.png'
  };

  constructor(
    private readonly catalogoService: CatalogoService,
    private readonly cartService: CartService,
    private readonly toastService: ToastService,
    private readonly cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.cargando = true;
    this.catalogoService.getCategorias().subscribe({
      next: (categorias) => {
        this.categorias = categorias;
        this.totalCategorias = categorias.length;
        this.catalogoService.getProductos().subscribe({
          next: (productos) => {
            // Filtrar productos que tengan descuento activo por fecha de caducidad
            // (misma lógica que el catálogo, sin depender de precioOferta del backend)
            const enOferta = productos.filter((p) => {
              const info = this.cartService.getDiscountInfo(p);
              return info.percentage > 0 && !info.isExpired;
            });
            this.productos = enOferta
              .slice(0, 8)
              .map((p) => this.mapProducto(p));

            this.slideActual = 0;
            this.cargando = false;
            this.cdr.detectChanges();
          },
          error: () => this.cargando = false
        });
      },
      error: () => this.cargando = false
    });
  }

  // ── Navegación ──────────────────────────────────────────────────────────────

  get totalSlides(): number {
    return this.chunkedProducts.length;
  }

  get puedeAnterior(): boolean {
    return this.slideActual > 0;
  }

  get puedeSiguiente(): boolean {
    return this.slideActual < this.totalSlides - 1;
  }

  anterior(): void {
    if (this.animando || !this.puedeAnterior) return;
    this.irA(this.slideActual - 1);
  }

  siguiente(): void {
    if (this.animando || !this.puedeSiguiente) return;
    this.irA(this.slideActual + 1);
  }

  irA(indice: number): void {
    if (this.animando || indice === this.slideActual) return;
    this.animando = true;
    this.slideActual = indice;
    // Desbloquear después de la transición CSS (300ms)
    setTimeout(() => { this.animando = false; }, 350);
  }

  // ── Productos ────────────────────────────────────────────────────────────────

  agregarProducto(producto: ProductoVista): void {
    if (producto.agotado) {
      return;
    }
    const productoApi: ProductoApi = {
      idProducto: producto.id,
      nombre: producto.nombre,
      descripcion: producto.descripcion,
      precioVenta: producto.precioOriginal,
      categoria: this.categorias.find((c) => c.nombre === producto.categoriaNombre) ?? null
    };
    this.cartService.add(productoApi, () => {
      this.toastService.mostrar('Producto agregado correctamente');
    });
  }

  /** Extrae la fecha de caducidad del producto (idéntico al catálogo). */
  private getFecha(producto: any): string {
    const fecha = producto.fechaCaducidad || producto.fecha_caducidad;
    if (!fecha) return '';
    if (Array.isArray(fecha)) {
      const mes = fecha[1] < 10 ? '0' + fecha[1] : fecha[1];
      const dia = fecha[2] < 10 ? '0' + fecha[2] : fecha[2];
      return `${fecha[0]}-${mes}-${dia}`;
    }
    return fecha;
  }

  private mapProducto(producto: ProductoApi): ProductoVista {
    const categoriaNombre = producto.categoria?.nombre ?? 'General';
    const categoriaKey = categoriaNombre.toLowerCase();
    const imagen = producto.imgUrl || this.imagenPorCategoria[categoriaKey] || 'assets/img/placeholder-pill.png';

    const precioOriginal = Number(producto.precioVenta);
    const precio = producto.precioConDescuento != null ? Number(producto.precioConDescuento) : precioOriginal;
    const descuentoPct = producto.descuentoPorcentaje != null ? Math.round(Number(producto.descuentoPorcentaje) * 100) : 0;

    return {
      id: producto.idProducto,
      nombre: producto.nombre,
      descripcion: producto.descripcion ?? 'Producto del catálogo BoticaAnita',
      precio,
      precioOriginal,
      descuentoPct,
      categoriaNombre,
      imagen,
      requiereReceta: this.requiereRecetaMedica(producto.nombre),
      agotado: this.cartService.estaAgotado(producto)
    };
  }

  get chunkedProducts(): ProductoVista[][] {
    const chunks: ProductoVista[][] = [];
    for (let i = 0; i < this.productos.length; i += this.productosPorSlide) {
      chunks.push(this.productos.slice(i, i + this.productosPorSlide));
    }
    return chunks;
  }

  private requiereRecetaMedica(nombre: string): boolean {
    if (!nombre) return false;
    const n = nombre.toLowerCase();
    return n.includes('clonazepam') || n.includes('losartan') || n.includes('losartán');
  }
}