package com.example.demo.services;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Enlace "Dejar de recibir promociones" de los correos promocionales.
 *
 * El enlace lleva el id del cliente y una firma (HMAC-SHA256 con el secreto del servidor), así nadie puede dar
 * de baja a otra persona cambiando el número en la URL, y no hace falta guardar tokens en la base de datos.
 */
@Component
public class EnlaceBaja {

    private final byte[] secreto;
    private final String frontendUrl;

    public EnlaceBaja(@Value("${jwt.secret:mi_clave_secreta_super_segura_de_al_menos_256_bits_para_HS256}") String secreto,
                      @Value("${app.frontend.url:http://localhost:4200}") String frontendUrl) {
        this.secreto = ("baja-promociones:" + secreto).getBytes(StandardCharsets.UTF_8);
        this.frontendUrl = frontendUrl.endsWith("/") ? frontendUrl.substring(0, frontendUrl.length() - 1) : frontendUrl;
    }

    public String firmar(Integer idUsuario) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secreto, "HmacSHA256"));
            byte[] firma = mac.doFinal(String.valueOf(idUsuario).getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(firma).substring(0, 22);
        } catch (Exception e) {
            throw new IllegalStateException("No se pudo firmar el enlace de baja", e);
        }
    }

    public boolean esValida(Integer idUsuario, String firma) {
        if (idUsuario == null || firma == null) return false;
        return MessageDigest.isEqual(firmar(idUsuario).getBytes(StandardCharsets.UTF_8),
                firma.getBytes(StandardCharsets.UTF_8));
    }

    /** URL de la página de baja en la tienda (la página llama al backend con u y f). */
    public String url(Integer idUsuario) {
        return frontendUrl + "/baja-promociones?u=" + idUsuario + "&f=" + firmar(idUsuario);
    }
}
