// Leitura de arquivos .sql como TEXTO para os specs (nada é executado): tira comentários e separa as instruções.

/** Sem os comentários (-- até o fim da linha), em minúsculas e com um espaço só. */
export function normalizarSql(bruto: string): string {
  return bruto
    .split(/\r?\n/)
    .map((linha) => linha.replace(/--.*$/, ""))
    .join("\n")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * As instruções de topo, na ordem, sem o ";" final. Respeita textos entre aspas simples e blocos $tag$ ... $tag$ (um ";"
 * dentro deles não separa). Receba o SQL já normalizado.
 */
export function instrucoes(sql: string): string[] {
  const saida: string[] = [];
  let atual = "";
  let i = 0;
  while (i < sql.length) {
    const dolar = /^\$[a-z_]*\$/.exec(sql.slice(i))?.[0];
    if (dolar) {
      const fim = sql.indexOf(dolar, i + dolar.length);
      const ate = fim < 0 ? sql.length : fim + dolar.length;
      atual += sql.slice(i, ate);
      i = ate;
    } else if (sql[i] === "'") {
      const fim = sql.indexOf("'", i + 1);
      const ate = fim < 0 ? sql.length : fim + 1;
      atual += sql.slice(i, ate);
      i = ate;
    } else if (sql[i] === ";") {
      if (atual.trim()) saida.push(atual.trim());
      atual = "";
      i += 1;
    } else {
      atual += sql[i];
      i += 1;
    }
  }
  if (atual.trim()) saida.push(atual.trim());
  return saida;
}
