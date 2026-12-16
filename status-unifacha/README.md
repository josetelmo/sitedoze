# status.unifacha.edu.br

Página de status **independente da infraestrutura da Unifacha**. Ela roda no GitHub (Actions + Pages), então continua no ar mesmo quando o site cai.

A cada ~5 minutos ela verifica:

| Serviço | Como verifica |
|---|---|
| Site | `unifacha.edu.br` responde e mostra o link de login |
| Secretaria Virtual – professor | `facha.edu.br/login-professor` abre e `professor.facha.edu.br` responde |
| Secretaria Virtual – aluno | `aluno.facha.edu.br` responde |
| Secretaria Virtual (logada) | Abre um navegador, **faz login como professor** e confere se a área logada carregou |
| Brightspace | `facha.brightspace.com/d2l/login` responde |
| Brightspace (logado) | Entra com o e-mail institucional (login Microsoft) e confere se chegou em `/d2l/home` |

Os itens "logados" só tentam o login se o servidor correspondente estiver no ar. Se o servidor caiu, eles aparecem como fora do ar, com a observação "não testado".

Quando um serviço falha em duas verificações seguidas, o monitor abre uma *issue* com o rótulo `queda`, e o GitHub envia um e-mail para quem acompanha o repositório. Quando o serviço volta, a issue é fechada sozinha.

## Como colocar no ar

1. Crie um repositório **público** no GitHub (o Pages gratuito exige repositório público) e copie para ele o conteúdo desta pasta.
2. **Settings → Secrets and variables → Actions → Secrets**: cadastre
   - `SVP_LOGIN` e `SVP_SENHA`: matrícula e senha de professor da Secretaria Virtual
   - `BS_LOGIN` e `BS_SENHA`: e-mail institucional completo e senha usados no Brightspace

   O ideal é usar uma **conta de teste** criada pela TI, e não a sua conta pessoal. Os secrets ficam criptografados e não aparecem nos logs. Sem eles, os itens "logados" aparecem como "Não configurado".
3. (Opcional) **Settings → Variables**: `SVP_TEXTO_LOGADO`, um texto que só aparece depois do login (o padrão é `Sair`).
4. **Settings → Pages**: em *Source*, escolha *Deploy from a branch*, depois a branch `main` e a pasta `/docs`.
5. **Settings → Actions → General → Workflow permissions**: marque *Read and write*.
6. Em **Actions → Verificar status → Run workflow**, rode a primeira verificação manualmente.
7. **DNS** (com a TI): crie um registro `CNAME` de `status.unifacha.edu.br` apontando para `<seu-usuario>.github.io`. Depois, em Settings → Pages, informe o domínio e ative *Enforce HTTPS*.

## Limitações

- O agendamento do GitHub não é exato: em horários de pico, uma execução pode atrasar de 5 a 15 minutos. Se o monitor ficar mais de 20 minutos sem enviar dados, a página mostra um aviso.
- O login do Brightspace foi escrito para o fluxo da Microsoft (e-mail → senha → "Continuar conectado?"), mas ainda não foi testado com uma conta real. Se a tela for diferente, ajuste o passo em `check.mjs`.
- Se a Unifacha exigir CAPTCHA ou autenticação em dois fatores nessas contas, o login automático não vai passar.

## Testar localmente

```bash
npm install && npx playwright install chromium
SVP_LOGIN=... SVP_SENHA=... node check.mjs
```
