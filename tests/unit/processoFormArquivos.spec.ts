// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { useArquivosDoFormulario } from "../../app/composables/useArquivosDoFormulario";
import {
  adicionarArquivosAoFormulario,
  LIMITE_ARQUIVOS_DO_FORMULARIO,
  mensagemDeCriacao,
  mensagemFinalDosDocumentos,
  quantosDocumentos,
  removerArquivoDoFormulario,
  rodapeDosArquivos,
  somaDosTamanhos,
  type ArquivoDoFormulario,
} from "../../app/utils/processoFormArquivos";
import { MENSAGEM_PROCESSO_JA_CRIADO } from "../../shared/utils/idNovoProcesso";

// A lista de documentos do formulário de NOVO processo: regras puras (limite de 10 no total, soma de tamanhos, recusa, remover, rodapé, textos ao
// salvar) e o estado do bloco (useArquivosDoFormulario). A validação de cada arquivo é a COMPARTILHADA (nome, bloqueados, vazio, 25 MB).

const MB = 1024 * 1024;
const arq = (name: string, size = 1000) => {
  const f = new File([new Uint8Array(1)], name, { type: "application/pdf" });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const muitos = (n: number, prefixo = "d") => Array.from({ length: n }, (_, i) => arq(`${prefixo}${i + 1}.pdf`));
const nomes = (l: readonly ArquivoDoFormulario[]) => l.map((a) => a.nome);

describe("o limite", () => {
  it("são 10 arquivos NO TOTAL", () => {
    expect(LIMITE_ARQUIVOS_DO_FORMULARIO).toBe(10);
  });
});

describe("adicionarArquivosAoFormulario", () => {
  it("lista vazia + válidos: todos entram, na ordem, com o nome normalizado e uma chave própria", () => {
    const { arquivos, recusados } = adicionarArquivosAoFormulario([], [arq("  pasta/Laudo.pdf. ", 10), arq("b.png", 20)]);
    expect(nomes(arquivos)).toEqual(["Laudo.pdf", "b.png"]);
    expect(arquivos.map((a) => a.tamanho)).toEqual([10, 20]);
    expect(new Set(arquivos.map((a) => a.chave)).size).toBe(2);
    expect(recusados).toEqual([]);
  });

  it("guarda o File original de cada linha (é ele que vai à fila)", () => {
    const f = arq("a.pdf");
    expect(adicionarArquivosAoFormulario([], [f]).arquivos[0]!.arquivo).toBe(f);
  });

  it("os que já estavam continuam, e os novos vêm depois", () => {
    const um = adicionarArquivosAoFormulario([], [arq("a.pdf")]);
    const dois = adicionarArquivosAoFormulario(um.arquivos, [arq("b.pdf")]);
    expect(nomes(dois.arquivos)).toEqual(["a.pdf", "b.pdf"]);
    expect(dois.arquivos[0]).toBe(um.arquivos[0]); // a mesma linha, sem recriar
  });

  it("não mexe na lista que recebeu (devolve uma nova)", () => {
    const atuais = adicionarArquivosAoFormulario([], [arq("a.pdf")]).arquivos;
    const copia = [...atuais];
    adicionarArquivosAoFormulario(atuais, [arq("b.pdf")]);
    expect(atuais).toEqual(copia);
  });

  it("exatamente 10 entram; do 11º em diante vêm como 'além de 10 por vez'", () => {
    const dez = adicionarArquivosAoFormulario([], muitos(10));
    expect(dez.arquivos).toHaveLength(10);
    expect(dez.recusados).toEqual([]);
    const doze = adicionarArquivosAoFormulario([], muitos(12));
    expect(doze.arquivos).toHaveLength(10);
    expect(doze.recusados).toEqual([
      { nome: "d11.pdf", motivo: "alem_do_limite", texto: "d11.pdf — além de 10 por vez." },
      { nome: "d12.pdf", motivo: "alem_do_limite", texto: "d12.pdf — além de 10 por vez." },
    ]);
  });

  it("o limite vale pelo TOTAL: com 8 na lista só cabem mais 2", () => {
    const oito = adicionarArquivosAoFormulario([], muitos(8)).arquivos;
    const r = adicionarArquivosAoFormulario(oito, muitos(5, "novo"));
    expect(r.arquivos).toHaveLength(10);
    expect(nomes(r.arquivos).slice(8)).toEqual(["novo1.pdf", "novo2.pdf"]);
    expect(r.recusados.map((x) => x.nome)).toEqual(["novo3.pdf", "novo4.pdf", "novo5.pdf"]);
  });

  it("com a lista cheia (10), qualquer escolha é recusada 'além de 10 por vez' e a lista não muda", () => {
    const cheia = adicionarArquivosAoFormulario([], muitos(10)).arquivos;
    const r = adicionarArquivosAoFormulario(cheia, [arq("mais.pdf")]);
    expect(r.arquivos).toHaveLength(10);
    expect(r.recusados).toEqual([{ nome: "mais.pdf", motivo: "alem_do_limite", texto: "mais.pdf — além de 10 por vez." }]);
  });

  it("depois de remover um, cabe outro", () => {
    const cheia = adicionarArquivosAoFormulario([], muitos(10)).arquivos;
    const menos = removerArquivoDoFormulario(cheia, cheia[0]!.chave);
    expect(adicionarArquivosAoFormulario(menos, [arq("cabe.pdf")]).arquivos).toHaveLength(10);
  });

  it("os inválidos NÃO ocupam as vagas", () => {
    const r = adicionarArquivosAoFormulario([], [arq("setup.exe"), arq("vazio.pdf", 0), ...muitos(10), arq("onze.pdf")]);
    expect(r.arquivos).toHaveLength(10);
    expect(r.recusados.map((x) => x.motivo)).toEqual(["bloqueado", "vazio", "alem_do_limite"]);
  });

  it.each([
    ["setup.exe", 1000, "bloqueado"],
    ["INSTALAR.MSI", 1000, "bloqueado"],
    ["a.pdf.exe", 1000, "bloqueado"],
    ["atalho.lnk", 1000, "bloqueado"],
    ["script.js", 1000, "bloqueado"],
    ["Vídeo.mp4", 26 * MB, "grande"],
    ["limite+1.pdf", 26_214_401, "grande"],
    ["vazio.pdf", 0, "vazio"],
    ["...", 10, "nome"],
    [`${"x".repeat(252)}.pdf`, 10, "nome_longo"],
  ])("recusa %s (%j bytes): %s", (nome, tamanho, motivo) => {
    const r = adicionarArquivosAoFormulario([], [arq(nome, tamanho)]);
    expect(r.arquivos).toEqual([]);
    expect(r.recusados).toHaveLength(1);
    expect(r.recusados[0]!.motivo).toBe(motivo);
  });

  it("aceita .docm, .iso e HTML (liberados de propósito) e o limite exato de 25 MB", () => {
    const r = adicionarArquivosAoFormulario([], [arq("m.docm"), arq("d.iso"), arq("p.html"), arq("limite.pdf", 26_214_400)]);
    expect(r.arquivos).toHaveLength(4);
    expect(r.recusados).toEqual([]);
  });

  it("os válidos do mesmo grupo entram mesmo com recusados no meio", () => {
    const r = adicionarArquivosAoFormulario([], [arq("a.pdf"), arq("setup.exe"), arq("b.pdf")]);
    expect(nomes(r.arquivos)).toEqual(["a.pdf", "b.pdf"]);
    expect(r.recusados.map((x) => x.nome)).toEqual(["setup.exe"]);
  });

  it("escolha vazia: nada muda", () => {
    const atuais = adicionarArquivosAoFormulario([], [arq("a.pdf")]).arquivos;
    expect(adicionarArquivosAoFormulario(atuais, [])).toEqual({ arquivos: atuais, recusados: [] });
  });
});

describe("removerArquivoDoFormulario", () => {
  const lista = adicionarArquivosAoFormulario([], [arq("a.pdf"), arq("b.pdf"), arq("c.pdf")]).arquivos;
  it("tira só a linha da chave", () => {
    expect(nomes(removerArquivoDoFormulario(lista, lista[1]!.chave))).toEqual(["a.pdf", "c.pdf"]);
  });
  it("chave que não existe: a lista como está (em outra instância)", () => {
    const r = removerArquivoDoFormulario(lista, "nao-existe");
    expect(r).toEqual(lista);
    expect(r).not.toBe(lista);
  });
  it("não altera a lista original", () => {
    removerArquivoDoFormulario(lista, lista[0]!.chave);
    expect(lista).toHaveLength(3);
  });
  it("remover todos deixa vazia", () => {
    let l = lista;
    for (const a of lista) l = removerArquivoDoFormulario(l, a.chave);
    expect(l).toEqual([]);
  });
});

describe("soma e rodapé", () => {
  const com = (...tamanhos: number[]) => tamanhos.map((tamanho) => ({ tamanho }));

  it("soma dos tamanhos", () => {
    expect(somaDosTamanhos([])).toBe(0);
    expect(somaDosTamanhos(com(1, 2, 3))).toBe(6);
    expect(somaDosTamanhos(com(10 * MB, 15 * MB))).toBe(25 * MB);
  });

  it("rodapé: vazio = ''; com 1, singular; com vários, plural; tamanho em pt-BR", () => {
    expect(rodapeDosArquivos([])).toBe("");
    expect(rodapeDosArquivos(com(Math.round(1.2 * MB)))).toBe("1 arquivo · 1,2 MB");
    expect(rodapeDosArquivos(com(Math.round(1.2 * MB), Math.round(3.3 * MB)))).toBe("2 arquivos · 4,5 MB");
    expect(rodapeDosArquivos(com(84 * 1024, 84 * 1024, 84 * 1024))).toBe("3 arquivos · 252 KB");
  });

  it("o total pode passar de 25 MB (o limite é por arquivo)", () => {
    expect(rodapeDosArquivos(com(...Array(10).fill(25 * MB)))).toBe("10 arquivos · 250 MB");
  });
});

describe("textos ao salvar", () => {
  it("quantosDocumentos: singular e plural", () => {
    expect(quantosDocumentos(1)).toBe("1 documento");
    expect(quantosDocumentos(2)).toBe("2 documentos");
    expect(quantosDocumentos(10)).toBe("10 documentos");
  });

  it("sem documentos nada muda em relação a hoje", () => {
    expect(mensagemDeCriacao("criado", 0)).toBe("Processo adicionado");
    expect(mensagemDeCriacao("ja_criado", 0)).toBe(MENSAGEM_PROCESSO_JA_CRIADO);
  });

  it("com documentos: 'Processo criado. Enviando N documento(s)…'", () => {
    expect(mensagemDeCriacao("criado", 1)).toBe("Processo criado. Enviando 1 documento…");
    expect(mensagemDeCriacao("criado", 3)).toBe("Processo criado. Enviando 3 documentos…");
  });

  it("'já criado' mantém a frase dele e acrescenta o envio", () => {
    expect(mensagemDeCriacao("ja_criado", 2)).toBe(`${MENSAGEM_PROCESSO_JA_CRIADO} Enviando 2 documentos…`);
  });

  it("ao terminar tudo: 'N documento(s) enviado(s)'", () => {
    expect(mensagemFinalDosDocumentos({ total: 1, enviados: 1, falhas: 0 })).toBe("1 documento enviado");
    expect(mensagemFinalDosDocumentos({ total: 3, enviados: 3, falhas: 0 })).toBe("3 documentos enviados");
  });

  it("se algum falhou: diz quantos e manda abrir o processo para tentar de novo", () => {
    expect(mensagemFinalDosDocumentos({ total: 1, enviados: 0, falhas: 1 })).toBe("1 documento não foi enviado. Abra o processo para tentar de novo.");
    expect(mensagemFinalDosDocumentos({ total: 3, enviados: 0, falhas: 3 })).toBe("3 documentos não foram enviados. Abra o processo para tentar de novo.");
    expect(mensagemFinalDosDocumentos({ total: 3, enviados: 2, falhas: 1 })).toBe("2 de 3 documentos enviados. 1 não foi enviado. Abra o processo para tentar de novo.");
    expect(mensagemFinalDosDocumentos({ total: 4, enviados: 1, falhas: 3 })).toBe("1 de 4 documentos enviados. 3 não foram enviados. Abra o processo para tentar de novo.");
  });

  it("tudo cancelado (nada enviado, nada falhado): sem mensagem", () => {
    expect(mensagemFinalDosDocumentos({ total: 2, enviados: 0, falhas: 0 })).toBe("");
  });
});

describe("useArquivosDoFormulario: o estado do bloco", () => {
  function usar() {
    let r!: ReturnType<typeof useArquivosDoFormulario>;
    const app = createApp(
      defineComponent({
        setup() {
          r = useArquivosDoFormulario();
          return () => h("div");
        },
      }),
    );
    app.mount(document.createElement("div"));
    return r;
  }

  it("começa vazio, sem aviso", () => {
    const f = usar();
    expect(f.arquivos.value).toEqual([]);
    expect(f.recusas.value).toEqual([]);
    expect(f.paraEnvio()).toEqual([]);
  });

  it("escolher: entram os válidos e o aviso traz os recusados", () => {
    const f = usar();
    f.escolher([arq("a.pdf"), arq("setup.exe")]);
    expect(nomes(f.arquivos.value)).toEqual(["a.pdf"]);
    expect(f.recusas.value.map((r) => r.texto)).toEqual(["setup.exe — programas não são aceitos."]);
  });

  it("uma nova escolha SEM recusados limpa o aviso anterior", () => {
    const f = usar();
    f.escolher([arq("setup.exe")]);
    expect(f.recusas.value).toHaveLength(1);
    f.escolher([arq("b.pdf")]);
    expect(f.recusas.value).toEqual([]);
  });

  it("escolher nada (cancelou o seletor): não mexe em nada, nem no aviso", () => {
    const f = usar();
    f.escolher([arq("setup.exe")]);
    f.escolher([]);
    expect(f.recusas.value).toHaveLength(1);
  });

  it("paraEnvio devolve os File originais, na ordem da lista", () => {
    const f = usar();
    const a = arq("a.pdf");
    const b = arq("b.pdf");
    f.escolher([a, b]);
    expect(f.paraEnvio()).toEqual([a, b]);
    expect(f.paraEnvio()[0]).toBe(a);
  });

  it("remover tira a linha; fecharAviso limpa o aviso", () => {
    const f = usar();
    f.escolher([arq("a.pdf"), arq("b.pdf"), arq("setup.exe")]);
    f.remover(f.arquivos.value[0]!.chave);
    expect(nomes(f.arquivos.value)).toEqual(["b.pdf"]);
    expect(f.recusas.value).toHaveLength(1);
    f.fecharAviso();
    expect(f.recusas.value).toEqual([]);
  });

  it("duas instâncias (dois formulários) não dividem estado: fechar um descarta só o dele", async () => {
    const um = usar();
    const dois = usar();
    um.escolher([arq("a.pdf")]);
    await nextTick();
    expect(dois.arquivos.value).toEqual([]);
  });
});
