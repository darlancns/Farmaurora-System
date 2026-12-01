// Storage falso (em memória) para os testes das rotas de documentos: o que o servidor usa de `supabase.storage.from(bucket)`.
// Os formatos de resposta e de erro são os que o @supabase/storage-js 2.116.0 devolve de verdade (conferidos com um fetch falso): ex.
// `info` de um objeto que não existe volta com status 400 e statusCode "404"; `createSignedUrl` não coloca nada de `download` na URL
// sem a opção. Nenhum acesso à rede.

export interface ErroDoStorage {
  message: string;
  name: string;
  status?: number;
  statusCode?: string;
}

export interface ObjetoFalso {
  tamanho: number;
  contentType: string | null;
  /** O que o remetente declarou em `metadata` (o servidor NUNCA deve confiar). */
  metadata: Record<string, unknown>;
}

export type OperacaoDoStorage = "createSignedUploadUrl" | "info" | "remove" | "createSignedUrl";

export interface ChamadaDoStorage {
  bucket: string;
  op: OperacaoDoStorage;
  caminhos: string[];
  opcoes?: unknown;
}

export class FakeStorage {
  readonly objetos = new Map<string, ObjetoFalso>();
  readonly chamadas: ChamadaDoStorage[] = [];
  private readonly tokens = new Map<string, string>();
  private readonly falhas: Array<{ op: OperacaoDoStorage; erro: ErroDoStorage; vezes: number; depois: number }> = [];
  private proximoToken = 1;

  private chave(bucket: string, caminho: string): string {
    return `${bucket}/${caminho}`;
  }

  /** A próxima(s) chamada(s) de `op` falha(m). `depois` = quantas chamadas dessa operação passam antes da falha. */
  falhar(op: OperacaoDoStorage, mensagem = "falha simulada", opcoes: { vezes?: number; depois?: number; status?: number; statusCode?: string } = {}): void {
    this.falhas.push({
      op,
      vezes: opcoes.vezes ?? 1,
      depois: opcoes.depois ?? 0,
      erro: { message: mensagem, name: "StorageApiError", status: opcoes.status ?? 500, statusCode: opcoes.statusCode ?? "500" },
    });
  }

  private tirarFalha(op: OperacaoDoStorage): ErroDoStorage | null {
    const f = this.falhas.find((x) => x.op === op);
    if (!f) return null;
    if (f.depois > 0) {
      f.depois -= 1;
      return null;
    }
    f.vezes -= 1;
    if (f.vezes <= 0) this.falhas.splice(this.falhas.indexOf(f), 1);
    return f.erro;
  }

  /** O que o NAVEGADOR faz com o token: envia o arquivo direto. Sem upsert: se já existe, recusa (como o Storage). */
  enviar(bucket: string, caminho: string, token: string, tamanho: number, contentType: string | null, metadata: Record<string, unknown> = {}): { ok: boolean } {
    if (this.tokens.get(this.chave(bucket, caminho)) !== token) return { ok: false };
    if (this.objetos.has(this.chave(bucket, caminho))) return { ok: false };
    this.objetos.set(this.chave(bucket, caminho), { tamanho, contentType, metadata });
    return { ok: true };
  }

  existe(bucket: string, caminho: string): boolean {
    return this.objetos.has(this.chave(bucket, caminho));
  }

  caminhosDoBucket(bucket: string): string[] {
    return [...this.objetos.keys()].filter((k) => k.startsWith(`${bucket}/`)).map((k) => k.slice(bucket.length + 1));
  }

  from(bucket: string) {
    return {
      createSignedUploadUrl: async (caminho: string, opcoes?: { upsert?: boolean }) => {
        this.chamadas.push({ bucket, op: "createSignedUploadUrl", caminhos: [caminho], opcoes });
        const falha = this.tirarFalha("createSignedUploadUrl");
        if (falha) return { data: null, error: falha };
        const token = `token-${this.proximoToken++}`;
        this.tokens.set(this.chave(bucket, caminho), token);
        return { data: { signedUrl: `https://storage.falso/object/upload/sign/${bucket}/${caminho}?token=${token}`, path: caminho, token }, error: null };
      },
      info: async (caminho: string) => {
        this.chamadas.push({ bucket, op: "info", caminhos: [caminho] });
        const falha = this.tirarFalha("info");
        if (falha) return { data: null, error: falha };
        const objeto = this.objetos.get(this.chave(bucket, caminho));
        if (!objeto) return { data: null, error: { message: "Object not found", name: "StorageApiError", status: 400, statusCode: "404" } satisfies ErroDoStorage };
        return {
          data: { id: "1", name: caminho, bucketId: bucket, size: objeto.tamanho, contentType: objeto.contentType ?? undefined, metadata: objeto.metadata },
          error: null,
        };
      },
      remove: async (caminhos: string[]) => {
        this.chamadas.push({ bucket, op: "remove", caminhos: [...caminhos] });
        const falha = this.tirarFalha("remove");
        if (falha) return { data: null, error: falha };
        const removidos: Array<{ name: string }> = [];
        for (const c of caminhos) if (this.objetos.delete(this.chave(bucket, c))) removidos.push({ name: c });
        return { data: removidos, error: null };
      },
      createSignedUrl: async (caminho: string, expiraEm: number, opcoes?: { download?: string | boolean }) => {
        this.chamadas.push({ bucket, op: "createSignedUrl", caminhos: [caminho], opcoes: { expiraEm, ...opcoes } });
        const falha = this.tirarFalha("createSignedUrl");
        if (falha) return { data: null, error: falha };
        if (!this.objetos.has(this.chave(bucket, caminho))) {
          return { data: null, error: { message: "Object not found", name: "StorageApiError", status: 400, statusCode: "404" } satisfies ErroDoStorage };
        }
        const download = opcoes?.download ? `&download=${opcoes.download === true ? "" : encodeURIComponent(String(opcoes.download))}` : "";
        return { data: { signedUrl: `https://storage.falso/object/sign/${bucket}/${caminho}?token=leitura-${expiraEm}${download}` }, error: null };
      },
    };
  }
}
