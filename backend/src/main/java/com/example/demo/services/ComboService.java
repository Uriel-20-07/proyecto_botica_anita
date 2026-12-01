package com.example.demo.services;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.demo.dto.PromocionDTO;
import com.example.demo.models.ComboActivo;
import com.example.demo.models.Producto;
import com.example.demo.models.User;
import com.example.demo.repositories.ComboActivoRepository;
import com.example.demo.repositories.ProductoRepository;
import com.example.demo.repositories.UserRepository;

/**
 * Combos de venta cruzada que el administrador activa desde "Venta Cruzada Recomendada".
 * El descuento lo aplica {@link PromocionService}; aquí se activan, desactivan y se avisa a los clientes.
 */
@Service
public class ComboService {

    /** Error con el código HTTP que debe devolver el controlador. */
    public static class ComboException extends RuntimeException {
        private final int status;

        public ComboException(int status, String mensaje) {
            super(mensaje);
            this.status = status;
        }

        public int getStatus() {
            return status;
        }
    }

    /** Datos planos del correo (el envío corre en otro hilo: nada de entidades JPA). */
    public record AvisoCombo(String destinatario, String nombreCliente, String titulo, String descripcion,
                             String nombrePrincipal, String imgPrincipal, String nombreAsociado, String imgAsociado,
                             int porcentaje, BigDecimal precioNormal, BigDecimal precioCombo,
                             String urlTienda, String urlBaja) {
    }

    private final ComboActivoRepository comboRepository;
    private final ProductoRepository productoRepository;
    private final UserRepository userRepository;
    private final PromocionService promocionService;
    private final EmailService emailService;
    private final EnlaceBaja enlaceBaja;
    private final String frontendUrl;

    public ComboService(ComboActivoRepository comboRepository, ProductoRepository productoRepository,
                        UserRepository userRepository, PromocionService promocionService, EmailService emailService,
                        EnlaceBaja enlaceBaja, @Value("${app.frontend.url:http://localhost:4200}") String frontendUrl) {
        this.comboRepository = comboRepository;
        this.productoRepository = productoRepository;
        this.userRepository = userRepository;
        this.promocionService = promocionService;
        this.emailService = emailService;
        this.enlaceBaja = enlaceBaja;
        this.frontendUrl = frontendUrl.endsWith("/") ? frontendUrl.substring(0, frontendUrl.length() - 1) : frontendUrl;
    }

    /** Clientes que recibirían el aviso (activos y sin baja de promociones). */
    @Transactional(readOnly = true)
    public long contarDestinatarios() {
        return userRepository.findAll().stream().filter(User::aceptaPromociones).count();
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listarActivos() {
        List<Map<String, Object>> lista = new ArrayList<>();
        for (ComboActivo c : comboRepository.findByActivoTrueOrderByIdComboAsc()) {
            Producto principal = productoRepository.findById(c.getProductoPrincipalId()).orElse(null);
            Producto asociado = productoRepository.findById(c.getProductoAsociadoId()).orElse(null);
            if (principal == null || asociado == null) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("idCombo", c.getIdCombo());
            m.put("descuento", c.getDescuento());
            m.put("descripcion", c.getDescripcion());
            m.put("creadoEn", c.getCreadoEn());
            m.put("correosEnviados", c.getCorreosEnviados());
            m.put("productoPrincipal", resumen(principal));
            m.put("productoAsociado", resumen(asociado));
            lista.add(m);
        }
        return lista;
    }

    /**
     * Activa el combo y, si se pide, avisa por correo a los clientes (después de guardar, en segundo plano).
     *
     * @return el combo activado y cuántos clientes van a recibir el aviso.
     */
    @Transactional
    public Map<String, Object> activar(Integer principalId, Integer asociadoId, BigDecimal descuento,
                                       String descripcion, boolean notificar) {
        if (principalId == null || asociadoId == null) {
            throw new ComboException(400, "Faltan los productos del combo.");
        }
        if (principalId.equals(asociadoId)) {
            throw new ComboException(400, "El combo necesita dos productos distintos.");
        }
        BigDecimal pct = descuento == null ? BigDecimal.TEN : descuento;
        if (pct.compareTo(BigDecimal.ONE) < 0 || pct.compareTo(BigDecimal.valueOf(90)) > 0) {
            throw new ComboException(400, "El descuento debe estar entre 1% y 90%.");
        }
        Producto principal = productoRepository.findById(principalId)
                .orElseThrow(() -> new ComboException(404, "El producto principal no existe."));
        Producto asociado = productoRepository.findById(asociadoId)
                .orElseThrow(() -> new ComboException(404, "El producto asociado no existe."));
        if (comboRepository.findFirstByProductoPrincipalIdAndProductoAsociadoIdAndActivoTrue(principalId, asociadoId)
                .isPresent()) {
            throw new ComboException(409, "Este combo ya está activo.");
        }

        ComboActivo combo = new ComboActivo();
        combo.setProductoPrincipalId(principalId);
        combo.setProductoAsociadoId(asociadoId);
        combo.setDescuento(pct.setScale(2, RoundingMode.HALF_UP));
        combo.setDescripcion(descripcion == null || descripcion.isBlank() ? null : descripcion.trim());
        combo.setActivo(true);
        combo.setCreadoEn(LocalDateTime.now(ZoneOffset.UTC));
        comboRepository.save(combo);

        // Si uno de los productos ya está en otra promoción (o vencido), el combo no se aplicaría.
        boolean aplica = promocionService.listarReglas().stream()
                .anyMatch(p -> p.id().equals("combo-" + combo.getIdCombo()));

        int avisados = 0;
        if (notificar && aplica) {
            PromocionDTO dto = promocionService.comboComoPromocion(combo, principal, asociado);
            List<AvisoCombo> avisos = new ArrayList<>();
            for (User u : userRepository.findAll()) {
                if (!u.aceptaPromociones() || u.getEmail() == null || u.getEmail().isBlank()) continue;
                avisos.add(new AvisoCombo(u.getEmail(), u.getNombre(), dto.titulo(), dto.descripcion(),
                        principal.getNombre(), principal.getImgUrl(), asociado.getNombre(), asociado.getImgUrl(),
                        (int) dto.porcentaje(), dto.precioNormal(), dto.precioPromo(),
                        frontendUrl + "/", enlaceBaja.url(u.getId())));
            }
            avisados = avisos.size();
            combo.setCorreosEnviados(avisados);
            comboRepository.save(combo);
            // Todo el lote en UNA tarea aparte, después de confirmar: el admin no espera al servidor de correo y
            // no se llena la cola de correos (que descarta lo que no cabe). Se envían uno por uno.
            AfterCommitRunner.run(() -> CompletableFuture.runAsync(() -> avisos.forEach(emailService::sendComboEmail)));
        }

        Map<String, Object> r = new LinkedHashMap<>();
        r.put("idCombo", combo.getIdCombo());
        r.put("aplica", aplica);
        r.put("correosEnviados", avisados);
        r.put("mensaje", !aplica
                ? "Combo guardado, pero uno de sus productos ya está en otra promoción, vencido o sin precio: "
                        + "no se aplicará y no se avisó a los clientes."
                : notificar ? "Combo activado. Se está avisando por correo a " + avisados + " clientes."
                        : "Combo activado (sin aviso por correo).");
        return r;
    }

    @Transactional
    public void desactivar(Integer principalId, Integer asociadoId) {
        ComboActivo combo = comboRepository
                .findFirstByProductoPrincipalIdAndProductoAsociadoIdAndActivoTrue(principalId, asociadoId)
                .orElseThrow(() -> new ComboException(404, "Ese combo no está activo."));
        combo.setActivo(false);
        combo.setDesactivadoEn(LocalDateTime.now(ZoneOffset.UTC));
        comboRepository.save(combo);
    }

    /** El cliente pidió no recibir más correos de promociones (enlace firmado del correo). */
    @Transactional
    public void darDeBaja(Integer idUsuario, String firma) {
        if (!enlaceBaja.esValida(idUsuario, firma)) {
            throw new ComboException(400, "El enlace no es válido.");
        }
        User u = userRepository.findById(idUsuario)
                .orElseThrow(() -> new ComboException(404, "El enlace no es válido."));
        u.setRecibePromociones(false);
        userRepository.save(u);
    }

    private static Map<String, Object> resumen(Producto p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("idProducto", p.getIdProducto());
        m.put("nombre", p.getNombre());
        m.put("imgUrl", p.getImgUrl());
        return m;
    }
}
