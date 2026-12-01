// Limitador de concorrência: no máximo `maximo` tarefas ao mesmo tempo; as outras esperam na ordem em que chegaram. Usado para as miniaturas
// da Grade (4 pedidos por vez). Testes: tests/unit/processoDocumentosMiniaturas.spec.ts.

export interface Limitador {
  executar<T>(tarefa: () => Promise<T>): Promise<T>;
  /** Quantas tarefas estão rodando agora. */
  emAndamento(): number;
  /** Quantas esperam a vez. */
  naFila(): number;
}

export function criarLimitador(maximo: number): Limitador {
  let rodando = 0;
  const espera: Array<() => void> = [];

  return {
    async executar<T>(tarefa: () => Promise<T>): Promise<T> {
      // Quem espera recebe a vaga DIRETO de quem terminou (o contador não desce), para uma chamada nova não furar a fila.
      if (rodando >= maximo) await new Promise<void>((resolver) => espera.push(resolver));
      else rodando += 1;
      try {
        return await tarefa();
      } finally {
        const proximo = espera.shift();
        if (proximo) proximo();
        else rodando -= 1;
      }
    },
    emAndamento: () => rodando,
    naFila: () => espera.length,
  };
}
