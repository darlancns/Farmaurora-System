import { defineEventHandler, setResponseHeader } from "h3";
import type { RespostaBuscaCompras } from "../../../shared/types/compra";
import type { AuthUser } from "../../../shared/types/auth";
import { exigirLeituraCompras } from "../../utils/comprasAcesso";
import { listarComprasParaBusca } from "../../utils/comprasStore";
import { responderErroDeCompra } from "../../utils/comprasErro";

// A base da busca de Compras: TODAS as compras de TODOS os meses, canceladas inclusive, sem paginação, só com o que se pesquisa ou se
// mostra no resultado (CompraBusca). Quem LÊ Compras (administrador, operacional, sócio; o mapa da conta decide). Rota fixa: ela vence
// `[id].get.ts` no roteador, e nenhum id de compra é "busca" (todos começam com "cmp_").
//
// O QUE SE DIGITA NÃO VEM AQUI: o filtro é todo no navegador. A rota não lê a query (um `?q=` é ignorado como qualquer parâmetro) nem o
// corpo, para nome de paciente não parar em URL nem em log de acesso; e não registra em log nada do que devolve.
// SEM CACHE: `no-store` (são dados de pacientes) e nada guardado no servidor — o rename de consultor muda compras.consultor sem mudar
// updated_at, então o cliente nunca pode confiar em id + updatedAt para reaproveitar o que já tinha.
export default defineEventHandler(async (event): Promise<RespostaBuscaCompras> => {
  const user: AuthUser | null | undefined = event.context.user;
  exigirLeituraCompras(user);
  setResponseHeader(event, "Cache-Control", "no-store");

  try {
    return { compras: await listarComprasParaBusca() };
  } catch (e) {
    return responderErroDeCompra(e);
  }
});
