-- Combos de venta cruzada activables desde el panel + baja de correos de promociones.
-- Aditivo e idempotente: se puede ejecutar más de una vez. No modifica datos existentes.

CREATE TABLE IF NOT EXISTS combos (
    id_combo               SERIAL PRIMARY KEY,
    producto_principal_id  INTEGER       NOT NULL,
    producto_asociado_id   INTEGER       NOT NULL,
    descuento              NUMERIC(5, 2) NOT NULL DEFAULT 10,
    descripcion            VARCHAR(300),
    activo                 BOOLEAN       NOT NULL DEFAULT TRUE,
    creado_en              TIMESTAMP     NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    desactivado_en         TIMESTAMP,
    correos_enviados       INTEGER
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_combos_principal') THEN
        ALTER TABLE combos ADD CONSTRAINT fk_combos_principal
            FOREIGN KEY (producto_principal_id) REFERENCES productos (id_producto);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_combos_asociado') THEN
        ALTER TABLE combos ADD CONSTRAINT fk_combos_asociado
            FOREIGN KEY (producto_asociado_id) REFERENCES productos (id_producto);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_combos_descuento') THEN
        ALTER TABLE combos ADD CONSTRAINT ck_combos_descuento CHECK (descuento >= 1 AND descuento <= 90);
    END IF;
END $$;

-- Un mismo par de productos solo puede tener un combo activo a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS ux_combos_par_activo
    ON combos (producto_principal_id, producto_asociado_id) WHERE activo;

-- Baja de correos de promociones (NULL = nunca eligió: se le envían).
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS recibe_promociones BOOLEAN;
