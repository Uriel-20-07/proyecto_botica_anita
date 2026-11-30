package com.example.demo.controllers;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.demo.models.Administrador;
import com.example.demo.repositories.AdministradorRepository;
import com.example.demo.services.RutaDespachoService;
import com.example.demo.services.RutaDespachoService.RutaException;

/**
 * Rutas multi-parada del motorizado. Solo las gestiona el asistente (pestaña
 * Rutas de su panel); el administrador no tiene acceso.
 *
 * Todas las operaciones exigen un token de asistente, porque las respuestas
 * incluyen direcciones y coordenadas de varios clientes.
 */
@RestController
@RequestMapping("/api/rutas")
public class RutaDespachoController {

    private final RutaDespachoService rutaService;
    private final AdministradorRepository administradorRepository;

    public RutaDespachoController(RutaDespachoService rutaService, AdministradorRepository administradorRepository) {
        this.rutaService = rutaService;
        this.administradorRepository = administradorRepository;
    }

    /** Pedidos de delivery pagados que aún no están en ninguna ruta. */
    @GetMapping("/despachables")
    public ResponseEntity<?> despachables() {
        return ejecutar(rutaService::listarDespachables);
    }

    /** Rutas planificadas o en curso. */
    @GetMapping
    public ResponseEntity<?> activas() {
        return ejecutar(rutaService::listarActivas);
    }

    @GetMapping("/{idRuta}")
    public ResponseEntity<?> detalle(@PathVariable Integer idRuta) {
        return ejecutar(() -> rutaService.detalle(idRuta));
    }

    /** Crea la ruta con los pedidos indicados, ya en el orden óptimo. Body: {"pedidoIds": [..]} */
    @PostMapping
    public ResponseEntity<?> crear(@RequestBody Map<String, List<Integer>> body) {
        return ejecutar(() -> rutaService.crear(body == null ? null : body.get("pedidoIds")));
    }

    /** Reordena manualmente. Body: {"pedidoIds": [..]} en el nuevo orden. */
    @PutMapping("/{idRuta}/orden")
    public ResponseEntity<?> reordenar(@PathVariable Integer idRuta, @RequestBody Map<String, List<Integer>> body) {
        return ejecutar(() -> rutaService.reordenar(idRuta, body == null ? null : body.get("pedidoIds")));
    }

    @PostMapping("/{idRuta}/optimizar")
    public ResponseEntity<?> optimizar(@PathVariable Integer idRuta) {
        return ejecutar(() -> rutaService.optimizar(idRuta));
    }

    @PostMapping("/{idRuta}/iniciar")
    public ResponseEntity<?> iniciar(@PathVariable Integer idRuta) {
        return ejecutar(() -> rutaService.iniciar(idRuta));
    }

    /** Cierra una parada: accion = entregar | suspender | cancelar. */
    @PutMapping("/{idRuta}/paradas/{idPedido}/{accion}")
    public ResponseEntity<?> cerrarParada(@PathVariable Integer idRuta, @PathVariable Integer idPedido,
            @PathVariable String accion) {
        return ejecutar(() -> rutaService.cerrarParada(idRuta, idPedido, accion));
    }

    /** Deshace una ruta que aún no sale. */
    @DeleteMapping("/{idRuta}")
    public ResponseEntity<?> eliminar(@PathVariable Integer idRuta) {
        return ejecutar(() -> {
            rutaService.eliminar(idRuta);
            return Map.of("ok", true);
        });
    }

    private ResponseEntity<?> ejecutar(Supplier<?> accion) {
        Optional<Administrador> usuario = usuarioActual();
        if (usuario.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Inicia sesión como asistente para gestionar rutas."));
        }
        if (!"asistente".equalsIgnoreCase(usuario.get().getRol())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "Solo el asistente puede gestionar las rutas de despacho."));
        }
        try {
            return ResponseEntity.ok(accion.get());
        } catch (RutaException e) {
            return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
        }
    }

    private Optional<Administrador> usuarioActual() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || auth.getName() == null) return Optional.empty();
        return administradorRepository.findByCorreoCorp(auth.getName());
    }
}
