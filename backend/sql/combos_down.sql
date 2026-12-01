-- Deshace combos_up.sql. Revierte primero el código del backend
-- (con ddl-auto=update la tabla y la columna se volverían a crear al arrancar).
DROP TABLE IF EXISTS combos;
ALTER TABLE usuarios DROP COLUMN IF EXISTS recibe_promociones;
