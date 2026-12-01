package com.example.demo.controllers;

import java.math.BigDecimal;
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
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.demo.models.Administrador;
import com.example.demo.repositories.AdministradorRepository;
import com.example.demo.services.ComboService;
import com.example.demo.services.ComboService.ComboException;

/**
 * Combos de venta cruzada.
 * <ul>
 *   <li>GET    /api/combos/activos                     (público) combos activos.</li>
 *   <li>GET    /api/combos/destinatarios               (admin) cuántos clientes recibirían el aviso.</li>
 *   <li>POST   /api/combos                             (admin) activa: {productoPrincipalId, productoAsociadoId,
 *       descuento, descripcion, notificar}.</li>
 *   <li>DELETE /api/combos/{principalId}/{asociadoId}  (admin) desactiva.</li>
 *   <li>POST   /api/combos/baja-promociones            (público) {u, f}: baja de los correos de promociones.</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/combos")
public class ComboController {

    private final ComboService comboService;
    private final AdministradorRepository administradorRepository;

    public ComboController(ComboService comboService, AdministradorRepository administradorRepository) {
        this.comboService = comboService;
        this.administradorRepository = administradorRepository;
    }

    @GetMapping("/activos")
    public ResponseEntity<?> activos() {
        return ResponseEntity.ok(comboService.listarActivos());
    }

    @GetMapping("/destinatarios")
    public ResponseEntity<?> destinatarios() {
        return comoAdmin(() -> Map.of("total", comboService.contarDestinatarios()));
    }

    @PostMapping
    public ResponseEntity<?> activar(@RequestBody Map<String, Object> body) {
        return comoAdmin(() -> comboService.activar(
                entero(body.get("productoPrincipalId")),
                entero(body.get("productoAsociadoId")),
                body.get("descuento") == null ? null : new BigDecimal(body.get("descuento").toString()),
                body.get("descripcion") == null ? null : body.get("descripcion").toString(),
                !Boolean.FALSE.equals(body.get("notificar"))));
    }

    @DeleteMapping("/{principalId}/{asociadoId}")
    public ResponseEntity<?> desactivar(@PathVariable Integer principalId, @PathVariable Integer asociadoId) {
        return comoAdmin(() -> {
            comboService.desactivar(principalId, asociadoId);
            return Map.of("ok", true);
        });
    }

    @PostMapping("/baja-promociones")
    public ResponseEntity<?> baja(@RequestBody Map<String, Object> body) {
        try {
            comboService.darDeBaja(entero(body.get("u")), body.get("f") == null ? null : body.get("f").toString());
            return ResponseEntity.ok(Map.of("ok", true));
        } catch (ComboException e) {
            return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
        } catch (NumberFormatException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "El enlace no es válido."));
        }
    }

    private ResponseEntity<?> comoAdmin(Supplier<?> accion) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        Optional<Administrador> admin = auth == null || auth.getName() == null
                ? Optional.empty() : administradorRepository.findByCorreoCorp(auth.getName());
        if (admin.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "No autorizado"));
        }
        if (!"admin".equalsIgnoreCase(admin.get().getRol())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "Solo el administrador puede gestionar combos."));
        }
        try {
            return ResponseEntity.ok(accion.get());
        } catch (ComboException e) {
            return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
        } catch (NumberFormatException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Datos del combo inválidos."));
        }
    }

    private static Integer entero(Object v) {
        if (v == null) return null;
        return Integer.valueOf(v.toString());
    }
}
