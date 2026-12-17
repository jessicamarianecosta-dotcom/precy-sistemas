/**
 * PRECY MONTAGEM — feature flags.
 *
 * REGISTRATION_MARKS_FEATURE_ENABLED: marcas de registro para plotter de
 * corte óptico. Ainda não definimos o modelo da plotter nem o programa de
 * corte, então este recurso nasce DESATIVADO por padrão. Com a flag em
 * `false`, nenhum controle aparece na interface e nenhuma marca é desenhada
 * na prévia ou nos arquivos exportados, mesmo que `registrationMarks.enabled`
 * seja alterado por algum outro caminho — é um segundo bloqueio, de
 * propósito, para que ninguém ligue isso sem querer. Só mude para `true`
 * depois que o modelo da plotter e o programa de corte estiverem definidos.
 */
export const REGISTRATION_MARKS_FEATURE_ENABLED = false
