-- Antecedentes complementarios (SIGER 0.9.1, contrato antecedentes-complementarios-v1.0). Aditiva y sin CHECK.
-- Nunca guarda el token: solo su huella. El RUN esperado y el texto solicitado se anulan al quedar la invitación
-- USADA, REVOCADA o VENCIDA; token_sha256 y cuerpo_sha256 se conservan para la idempotencia.
CREATE TABLE invitacion_antecedentes (
    public_id CHAR(36) PRIMARY KEY,
    estado VARCHAR(12) NOT NULL,
    token_sha256 CHAR(64) UNIQUE,
    cuerpo_sha256 CHAR(64),
    run_numero VARCHAR(8),
    run_dv CHAR(1),
    texto_solicitado VARCHAR(1000),
    folio_siger VARCHAR(40),
    vence_en_ms BIGINT,
    creada_ms BIGINT,
    revocada_ms BIGINT,
    causa_revocacion VARCHAR(16),
    usada_ms BIGINT,
    entrega_id CHAR(36) UNIQUE,
    registrada_ms BIGINT NOT NULL
);
CREATE INDEX ix_invitacion_antecedentes_vence ON invitacion_antecedentes(estado,vence_en_ms);
