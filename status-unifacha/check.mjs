// Verifica os serviços da Unifacha e grava docs/status.json e docs/history.json.
// Credenciais (opcionais) vêm de variáveis de ambiente / GitHub Secrets:
//   SVP_LOGIN, SVP_SENHA  -> login de professor na Secretaria Virtual
//   BS_LOGIN,  BS_SENHA   -> conta de teste do Brightspace
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";

const TIMEOUT = 30_000;
const LENTO_MS = 8_000; // acima disso, marca como "lento"
const HISTORICO_MAX = 2016; // ~7 dias de verificações a cada 5 min

const env = process.env;

// ---------- verificações ----------

async function http(url, { contem } = {}) {
  const t0 = Date.now();
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { "user-agent": "status-unifacha/1.0 (+monitoramento)" },
  });
  const corpo = await res.text();
  const ms = Date.now() - t0;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (contem && !corpo.includes(contem)) throw new Error(`página sem "${contem}"`);
  return ms;
}

async function comNavegador(fn) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(TIMEOUT);
    const t0 = Date.now();
    await fn(page);
    return Date.now() - t0;
  } finally {
    await browser.close();
  }
}

const servicos = [
  {
    id: "site",
    nome: "Site",
    descricao: "unifacha.edu.br",
    run: () => http("https://unifacha.edu.br/", { contem: "login-aluno" }),
  },
  {
    id: "secretaria",
    nome: "Secretaria Virtual – professor",
    descricao: "Página de login e servidor professor.facha.edu.br",
    run: async () => {
      const ms = await http("https://facha.edu.br/login-professor", { contem: "professor.facha.edu.br" });
      return ms + (await http("https://professor.facha.edu.br/"));
    },
  },
  {
    id: "secretaria-aluno",
    nome: "Secretaria Virtual – aluno",
    descricao: "Servidor aluno.facha.edu.br",
    run: async () => {
      // o formulário de login posta aqui; qualquer resposta < 500 conta
      const t0 = Date.now();
      const r = await fetch("https://aluno.facha.edu.br/", { redirect: "follow", signal: AbortSignal.timeout(TIMEOUT) });
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      return Date.now() - t0;
    },
  },
  {
    id: "secretaria-logada",
    nome: "Secretaria Virtual (logada)",
    descricao: "Entra com o login de professor e abre a área logada",
    precisa: ["SVP_LOGIN", "SVP_SENHA"],
    depende: "secretaria", // se o servidor do professor caiu, nem tenta logar
    run: () =>
      comNavegador(async (page) => {
        await page.goto("https://facha.edu.br/login-professor");
        await page.fill("#login", env.SVP_LOGIN);
        await page.fill("#senha", env.SVP_SENHA);
        await Promise.all([
          page.waitForURL(/professor\.facha\.edu\.br/, { timeout: TIMEOUT }),
          page.click('input[type="submit"][name="submit"]'),
        ]);
        await page.waitForLoadState("domcontentloaded");
        // Se voltou a mostrar campo de senha, o login não passou.
        if (await page.locator('input[type="password"]:visible').count()) {
          throw new Error("login não concluído (tela de senha reapareceu)");
        }
        // Texto que só aparece logado (ajuste em SVP_TEXTO_LOGADO se preciso)
        const marca = env.SVP_TEXTO_LOGADO || "Sair";
        await page.getByText(marca, { exact: false }).first().waitFor({ timeout: TIMEOUT });
      }),
  },
  {
    id: "brightspace",
    nome: "Brightspace",
    descricao: "facha.brightspace.com",
    run: () => http("https://facha.brightspace.com/d2l/login"),
  },
  {
    id: "brightspace-logado",
    nome: "Brightspace (logado)",
    descricao: "Entra com o e-mail institucional e abre a página inicial",
    precisa: ["BS_LOGIN", "BS_SENHA"],
    depende: "brightspace",
    run: () =>
      comNavegador(async (page) => {
        await page.goto("https://facha.brightspace.com/d2l/login");
        // O Brightspace da Facha usa o e-mail institucional (login único, provavelmente Microsoft).
        await page.getByText(/Entre com seu email/i).first().click();
        await page.waitForURL((u) => !u.hostname.endsWith("brightspace.com"), { timeout: TIMEOUT });
        // Tela da Microsoft: e-mail -> Avançar -> senha -> Entrar -> "Continuar conectado?"
        await page.fill('input[type="email"]', env.BS_LOGIN);
        await page.click('input[type="submit"]');
        await page.fill('input[type="password"]', env.BS_SENHA);
        await page.click('input[type="submit"]');
        const manter = page.locator("#idBtn_Back"); // "Não" em "Continuar conectado?"
        await Promise.race([
          page.waitForURL(/brightspace\.com\/d2l\/home/, { timeout: TIMEOUT }),
          manter.waitFor({ timeout: TIMEOUT }).then(() => manter.click()),
        ]);
        await page.waitForURL(/brightspace\.com\/d2l\/home/, { timeout: TIMEOUT });
      }),
  },
];

// ---------- execução ----------

async function verificar(s, anteriores) {
  const faltando = (s.precisa || []).filter((v) => !env[v]);
  if (faltando.length) {
    return { status: "sem-dados", erro: `configure ${faltando.join(", ")}` };
  }
  const base = s.depende && anteriores[s.depende];
  if (base?.status === "fora") {
    return { status: "fora", erro: "não testado: o servidor está fora do ar" };
  }
  let ultimoErro;
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const ms = await s.run();
      return { status: ms > LENTO_MS ? "lento" : "ok", ms };
    } catch (e) {
      ultimoErro = e;
    }
  }
  return { status: "fora", erro: String(ultimoErro?.message || ultimoErro).slice(0, 200) };
}

async function lerJson(caminho, padrao) {
  try {
    return JSON.parse(await readFile(caminho, "utf8"));
  } catch {
    return padrao;
  }
}

const agora = new Date().toISOString();
// 1º as verificações simples (em paralelo); depois os logins, que dependem delas
const porId = {};
const rodar = async (lista) => {
  const r = await Promise.all(lista.map((s) => verificar(s, porId)));
  lista.forEach((s, i) => (porId[s.id] = { id: s.id, nome: s.nome, descricao: s.descricao, ...r[i] }));
};
await rodar(servicos.filter((s) => !s.depende));
await rodar(servicos.filter((s) => s.depende));
const resultados = servicos.map((s) => porId[s.id]);

const status = { verificadoEm: agora, servicos: resultados };
await writeFile("docs/status.json", JSON.stringify(status, null, 2) + "\n");

const historico = await lerJson("docs/history.json", []);
historico.push({ t: agora, r: Object.fromEntries(resultados.map((r) => [r.id, r.status])) });
await writeFile("docs/history.json", JSON.stringify(historico.slice(-HISTORICO_MAX)) + "\n");

for (const r of resultados) {
  console.log(`${r.status.padEnd(9)} ${r.nome}${r.ms ? ` (${r.ms} ms)` : ""}${r.erro ? ` — ${r.erro}` : ""}`);
}
