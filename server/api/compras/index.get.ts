import { defineEventHandler, getQuery, createError } from "h3";
import type { ListaCompras } from "../../../shared/types/compra";
import type { AuthUser } from "../../../shared/types/auth";
import { validarConsultaListaCompras } from "../../../shared/utils/compraValidacao";
import { exigirLeituraCompras } from "../../utils/comprasAcesso";
import { anoMesDeBrasilia, listarComprasDoMes } from "../../utils/comprasStore";
import { responderErroDeCompra } from "../../utils/comprasErro";

// Lista as compras de um mês para o painel esquerdo: `?ano_mes=AAAA-MM` (sem ele, o mês ATUAL de Brasília) e `?pagina=` ("mostrar mais": 50 por vez, `temMais` diz se há outra página). A lista traz
// SEMPRE as canceladas junto das ativas. O `?incluir_canceladas=` e o `?status=` que existiam deixaram de existir e, se vierem (com qualquer
// valor), são ignorados como qualquer parâmetro desconhecido. Quem LÊ Compras (administrador,
// operacional, sócio; o mapa da conta decide). Cada compra vem só com o necessário para a linha (sem valores, contatos nem endereços;
// o detalhe é GET /api/compras/:id) e a resposta traz os `totais` { ativas, canceladas } do mês inteiro. A ordem: `?ordem=numero` (o padrão: maior Nº primeiro)
// ou `?ordem=recentes` (a versão mais nova primeiro), e `?inverter=1` vira de cabeça para baixo.
export default defineEventHandler(async (event): Promise<ListaCompras> => {
  const user: AuthUser | null | undefined = event.context.user;
  exigirLeituraCompras(user);

  const consulta = validarConsultaListaCompras(getQuery(event), anoMesDeBrasilia());
  if (!consulta.ok) throw createError({ statusCode: 400, statusMessage: consulta.erro });

  try {
    return await listarComprasDoMes(consulta.valor.anoMes, {
      pagina: consulta.valor.pagina,
      ordem: consulta.valor.ordem,
      inverter: consulta.valor.inverter,
    });
  } catch (e) {
    return responderErroDeCompra(e);
  }
});
