// Abre uma issue no GitHub quando um serviço falha em 2 verificações seguidas
// e fecha quando ele volta. Quem "assiste" o repositório recebe e-mail.
import { readFile } from "node:fs/promises";

const { GH_TOKEN, GITHUB_REPOSITORY } = process.env;
if (!GH_TOKEN || !GITHUB_REPOSITORY) {
  console.log("sem GH_TOKEN/GITHUB_REPOSITORY: alertas desligados");
  process.exit(0);
}

const api = async (caminho, opts = {}) => {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${caminho}`, {
    ...opts,
    headers: {
      authorization: `Bearer ${GH_TOKEN}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
    },
  });
  if (!res.ok) throw new Error(`${caminho}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
};

const historico = JSON.parse(await readFile("docs/history.json", "utf8"));
const status = JSON.parse(await readFile("docs/status.json", "utf8"));
const [anterior, atual] = historico.slice(-2);
if (!atual) process.exit(0);

const abertas = await api("/issues?state=open&labels=queda&per_page=100");

for (const s of status.servicos) {
  const rotulo = `[queda] ${s.nome}`;
  const issue = abertas.find((i) => i.title === rotulo);
  const caiu = atual.r[s.id] === "fora" && anterior?.r[s.id] === "fora";
  const voltou = atual.r[s.id] === "ok" || atual.r[s.id] === "lento";

  if (caiu && !issue) {
    await api("/issues", {
      method: "POST",
      body: JSON.stringify({
        title: rotulo,
        labels: ["queda"],
        body: `**${s.nome}** está fora do ar desde ${anterior.t} (UTC).\n\nErro: \`${s.erro}\``,
      }),
    });
    console.log("aberta:", rotulo);
  } else if (voltou && issue) {
    await api(`/issues/${issue.number}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: `Voltou ao ar em ${atual.t} (UTC).` }),
    });
    await api(`/issues/${issue.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
    console.log("fechada:", rotulo);
  }
}
