package com.example.demo.models;

import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Ruta multi-parada de un motorizado: un solo viaje que sale de la botica y
 * pasa por varios pedidos en el orden indicado por {@code Pedido.ordenParada}.
 *
 * Tabla en BD: "rutas_despacho" (ver backend/sql/rutas_up.sql).
 *
 * Estados:
 * - PLANIFICADA: armada en el panel, aún no sale de la botica (se puede reordenar o deshacer).
 * - EN_CURSO: el motorizado salió; sus pedidos están EN_CAMINO.
 * - FINALIZADA: todas las paradas se cerraron (entregadas, suspendidas o canceladas).
 * - CANCELADA: reservado para anulaciones (las rutas planificadas se eliminan).
 */
@Entity
@Table(name = "rutas_despacho")
@Data
@NoArgsConstructor
public class RutaDespacho {

    public static final String PLANIFICADA = "PLANIFICADA";
    public static final String EN_CURSO = "EN_CURSO";
    public static final String FINALIZADA = "FINALIZADA";
    public static final String CANCELADA = "CANCELADA";

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id_ruta")
    private Integer idRuta;

    @Column(name = "estado", nullable = false, length = 20)
    private String estado = PLANIFICADA;

    /** Repartidor asignado (opcional; aún no existe una entidad de repartidores). */
    @Column(name = "repartidor_id")
    private Integer repartidorId;

    @Column(name = "creada_en", nullable = false)
    private LocalDateTime creadaEn;

    @Column(name = "iniciada_en")
    private LocalDateTime iniciadaEn;

    @Column(name = "finalizada_en")
    private LocalDateTime finalizadaEn;

    /** Distancia total estimada (línea recta entre paradas), en metros. */
    @Column(name = "distancia_m")
    private Integer distanciaM;

    /** Duración total estimada de la ruta, en segundos. */
    @Column(name = "duracion_s")
    private Integer duracionS;
}
