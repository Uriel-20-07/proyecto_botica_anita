package com.example.demo.models;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonIgnore;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.NoArgsConstructor;
import lombok.ToString;

/**
 * Entidad JPA que representa un pedido (orden de compra) de un usuario.
 * 
 * Tabla en BD: "pedidos"
 * 
 * Un pedido es la cabecera de una compra completada. Los productos
 * específicos que se compraron se almacenan en DetallePedido.
 * 
 * Estados posibles:
 * - "PENDIENTE": registrado pero no pagado/procesado.
 * - "PAGADO": pago procesado exitosamente.
 * - "EN_CAMINO": repartidor en ruta de entrega.
 * - "COMPLETADO": pedido entregado.
 * - "CANCELADO": pedido anulado.
 */
@Entity
@Table(name = "pedidos")
@Data
@NoArgsConstructor
@AllArgsConstructor
public class Pedido {

    /** Identificador único del pedido (autoincremental). */
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id_pedido")
    private Integer idPedido;

    /**
     * Usuario que realizó el pedido.
     * ManyToOne: un usuario puede tener múltiples pedidos.
     * La FK "id_usuario" referencia la PK "id_usuario" de la tabla "usuarios".
     */
    @ManyToOne
    @JoinColumn(name = "id_usuario", referencedColumnName = "id_usuario")
    private User usuario;

    /** Fecha y hora en que se realizó el pedido. */
    private LocalDateTime fecha;

    /** Estado actual del pedido ("PENDIENTE", "PAGADO", "EN_CAMINO", "COMPLETADO", etc.). */
    private String estado;

    /**
     * Total monetario del pedido (puede incluir descuentos por cupón).
     * Se usa BigDecimal para evitar errores de precisión con montos monetarios.
     */
    private BigDecimal total;

    /** Dirección o establecimiento de recojo del pedido. */
    @Column(name = "direccion_envio", nullable = true)
    private String direccionEnvio;

    /**
     * Indica si el pedido es de envío a domicilio (true) o recojo en tienda
     * (false). El nombre es histórico: antes el único envío era el "urgente".
     */
    @Column(name = "es_urgente", nullable = false, columnDefinition = "boolean default false")
    private boolean esUrgente = false;

    /** Distrito de entrega o recojo. */
    @Column(name = "distrito", nullable = true)
    private String distrito;

    /** Método de pago utilizado. */
    @Column(name = "metodo_pago", nullable = true)
    private String metodoPago;

    /** ID de la receta médica asociada (opcional, null si no requiere). */
    @Column(name = "id_receta", nullable = true)
    private Integer idReceta;

    // ==========================================
    // CAMPOS PARA SEGUIMIENTO Y GEOLOCALIZACIÓN
    // ==========================================

    /** Latitud de la dirección de entrega del cliente. */
    @Column(name = "latitud_entrega", precision = 10, scale = 8)
    private BigDecimal latitudEntrega;

    /** Longitud de la dirección de entrega del cliente. */
    @Column(name = "longitud_entrega", precision = 11, scale = 8)
    private BigDecimal longitudEntrega;

    /** ID del repartidor asignado al pedido. */
    @Column(name = "repartidor_id")
    private Integer repartidorId;

    /** Latitud en tiempo real del repartidor. */
    @Column(name = "latitud_repartidor", precision = 10, scale = 8)
    private BigDecimal latitudRepartidor;

    /** Longitud en tiempo real del repartidor. */
    @Column(name = "longitud_repartidor", precision = 11, scale = 8)
    private BigDecimal longitudRepartidor;

    /** Última fecha y hora de actualización del GPS del repartidor. */
    @Column(name = "ultima_actualizacion_ubicacion")
    private LocalDateTime ultimaActualizacionUbicacion;

    /** Número de operación del pago por Plin (null para otros métodos). */
    @Column(name = "numero_operacion", nullable = true, length = 20)
    private String numeroOperacion;

    // ==========================================
    // RUTA MULTI-PARADA DEL MOTORIZADO
    // ==========================================

    /**
     * Ruta de despacho a la que pertenece el pedido (null si aún no se despacha).
     * Se guarda como id simple (FK en BD) para que la serialización del pedido
     * no arrastre la ruta completa.
     */
    @Column(name = "id_ruta")
    private Integer idRuta;

    /** Posición del pedido dentro de la ruta: 1, 2, 3... */
    @Column(name = "orden_parada")
    private Integer ordenParada;

    /** Momento (UTC) en que se cerró la parada: entregado, suspendido o cancelado. */
    @Column(name = "entregado_en")
    private LocalDateTime entregadoEn;

    /**
     * Envío urgente (S/ 10): el cliente pagó prioridad y va primero en las rutas.
     * Solo aplica si es_urgente = true (delivery). null/false = envío normal (S/ 5).
     */
    @Column(name = "envio_urgente")
    private Boolean envioUrgente;

    /**
     * Pedido programado (UTC): hecho fuera del horario de atención, se atiende
     * desde esta hora (recojo 7:00 a. m., delivery 7:30 a. m. de Lima). Un recojo
     * no recogido a tiempo al cierre también se reprograma aquí. null = de inmediato.
     */
    @Column(name = "disponible_desde")
    private LocalDateTime disponibleDesde;

    /** true si el pedido aún no se puede atender (programado para más tarde). */
    public boolean estaProgramado(LocalDateTime ahoraUtc) {
        return disponibleDesde != null && ahoraUtc.isBefore(disponibleDesde);
    }

    /** true si es delivery con prioridad urgente pagada. */
    public boolean esEnvioPrioritario() {
        return esUrgente && Boolean.TRUE.equals(envioUrgente);
    }

    /**
     * Detalles (productos) del pedido.
     *
     * Se deja en LAZY por defecto para no cargar la colección en consultas que
     * no la necesitan (listados de administración, scheduler, etc.). El
     * historial del cliente la carga explícitamente con @EntityGraph.
     *
     * @JsonIgnore evita recursión al serializar Pedido directamente en otros
     * endpoints (DetallePedido apunta de vuelta a Pedido).
     */
    @OneToMany(mappedBy = "pedido", fetch = FetchType.LAZY)
    @JsonIgnore
    @ToString.Exclude
    @EqualsAndHashCode.Exclude
    private List<DetallePedido> detalles = new ArrayList<>();
}
