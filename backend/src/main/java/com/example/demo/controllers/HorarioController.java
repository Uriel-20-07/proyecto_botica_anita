package com.example.demo.controllers;

import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.demo.services.HorarioAtencion;

/**
 * Horario de atención en este momento (hora de Lima): qué opciones de entrega
 * se pueden elegir en el checkout y desde cuándo se atiende un pedido nuevo.
 * Es público: no expone datos de nadie.
 */
@RestController
@RequestMapping("/api/horario")
public class HorarioController {

    private final HorarioAtencion horario;

    public HorarioController(HorarioAtencion horario) {
        this.horario = horario;
    }

    @GetMapping
    public Map<String, Object> actual() {
        return horario.estadoActual();
    }
}
