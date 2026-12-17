# Clima 72

Monitoramento do clima com mapa interativo: condição atual e previsão de 72 horas em um raio de 30 km da região escolhida, com resumo diário às 05:30, atualizações às 11:30, 17:30 e 23:30 e alertas no Telegram.

**Custo: zero.** Tudo usa serviços gratuitos e sem chave de API:

| Parte | Serviço gratuito |
|---|---|
| Previsão (15 pontos no raio de 30 km) e busca de cidades | Open-Meteo |
| Mapa | Esri Dark Gray (fundo escuro, sem chave) + OpenStreetMap + Leaflet |
| Hospedagem do app | GitHub Pages |
| Resumo 05:30, atualizações de 6 em 6 h e alertas | GitHub Actions + bot do Telegram |

## O que o app mostra
- Clima atual no centro da região (temperatura, sensação, umidade, vento, rajadas, nuvens).
- Mapa meteorológico em tela larga, fundo escuro: cores contínuas sobre ~150 × 150 km (grade de 121 pontos) para temperatura, chuva, vento, rajadas e nuvens; partículas de vento animadas; linha do tempo de 72 h com animação (▶); valor ao passar o mouse e detalhe ao clicar; fundo em mapa escuro ou satélite; raio de 30 km destacado.
- Alertas para 72 h em toda a região: tempestade, granizo, chuva forte (≥10 mm/h) e muito forte (≥25 mm/h), rajadas (≥60 km/h) e vendaval (≥80 km/h), calor (≥35 °C), frio (≤5 °C), umidade baixa (≤20%).
- Gráfico de 72 h, resumo de 3 dias e tabela por ponto.
- Clique no mapa, arraste o marcador, busque uma cidade ou use sua localização para trocar a região.

## Como colocar no ar (uma vez, ~10 min)
1. **Crie um repositório no GitHub** (público = minutos de Actions ilimitados) e envie esta pasta:
   ```bash
   git remote add origin https://github.com/JoaoPedroP/Clima-72.git
   git push -u origin main
   ```
2. **Ative o GitHub Pages:** Settings → Pages → Source: *GitHub Actions*. O workflow "Publicar app" publica em `https://clima.jppereira.net/`.
3. **Crie o bot do Telegram:** fale com `@BotFather`, envie `/newbot` e guarde o token. Mande qualquer mensagem para o seu bot e abra `https://api.telegram.org/bot<TOKEN>/getUpdates` para ver o `chat.id`.
4. **Secrets** (Settings → Secrets and variables → Actions → *Secrets*): `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`.
5. **Variáveis** (mesma tela, aba *Variables*): abra o app, escolha a região e copie o bloco da seção "Resumo diário às 05:30": `LAT`, `LON`, `REGION_NAME`, `APP_URL`. Opcional: `TZ_NAME` (padrão `America/Sao_Paulo`).
6. **Teste:** Actions → "Resumo diário (Telegram)" → *Run workflow*. A mensagem chega na hora.

A região do Telegram fica em `config/region.json` (edite pelo próprio GitHub para trocar). Variáveis do repositório com o mesmo nome, se existirem, têm prioridade sobre o arquivo.

## Compartilhar com outras pessoas
- **App:** basta enviar o link do site; não precisa de conta nem instalação.
- **Telegram:** `TELEGRAM_CHAT_ID` aceita vários destinos separados por vírgula, por exemplo `123456789,-1001234567890`. Cada pessoa precisa abrir o bot e tocar em **Iniciar** uma vez (o Telegram não deixa bots escreverem primeiro). Alternativa sem nenhum passo para quem recebe: um **canal** do Telegram com o bot como administrador; quem entrar pelo link do canal recebe tudo.

## Agendamentos
- **Atualizações de 6 em 6 h:** às 11:30, 17:30 e 23:30 chega uma mensagem curta: agora, próximas 6 horas, noite ou amanhã, alertas das próximas 24 h e o que mudou desde a mensagem anterior. A previsão enviada fica guardada no cache do GitHub Actions (gratuito) para essa comparação. Para testar: Actions → "Atualizações 6 em 6 h (Telegram)" → *Run workflow*. Para tirar um horário, apague-o das linhas `cron` em `.github/workflows/updates.yml`.
- **Resumo diário:** dispara às 05:00 (Brasília) e espera até 05:30 exatas para enviar. O agendador do GitHub costuma atrasar alguns minutos, e essa folga de 30 min absorve o atraso.
- **Alertas severos:** a cada 3 horas verifica as 3 horas seguintes e só manda mensagem se houver risco laranja/vermelho. Se já houve verificação nos últimos 100 min, não repete.
- **Mensagem extra (🔔 Mudança na previsão):** na verificação de alertas (a cada 3 h), compara a previsão com a da última mensagem e manda uma extra só se a chuva entrou ou saiu das próximas 6 h ou surgiu alerta novo. Não manda entre 22h e 6h, nem até 2 h depois de outra mensagem.
- **Sem mensagem fora de hora:** cada envio tem uma janela (resumo: 02:30–07:59; atualizações: até ~1h30 depois do horário). Disparo do GitHub que chegar atrasado além disso é descartado, e só um envio por janela é feito.

Num repositório privado, o plano gratuito tem 2.000 min/mês de Actions; isto usa no máximo ~1.000 (o resumo fica até 30 min esperando). Em repositório público não há limite.

## Desenvolvimento
```bash
npm test                      # testes da lógica (sem rede)
npm run dev                   # serve o app em http://localhost:5173
DRY_RUN=1 LAT=-23.55 LON=-46.63 REGION_NAME="São Paulo" npm run report   # imprime a mensagem sem enviar
```

## Envio no horário certo (despertador externo, gratuito)

O agendador do GitHub atrasa horas ou descarta disparos em repositórios pequenos. Para o Telegram chegar no minuto certo, um serviço gratuito (cron-job.org) chama o GitHub um ou dois minutos antes; o robô espera até o horário exato e envia. Os agendamentos do próprio GitHub continuam como reserva e nunca repetem uma mensagem já enviada.

1. **Chave do GitHub** (só para disparar os envios): GitHub → Settings → Developer settings → Personal access tokens → *Fine-grained tokens* → *Generate new token*. Em *Repository access* escolha **Only select repositories → Clima-72**; em *Permissions → Repository permissions* marque **Actions: Read and write** (nada mais). Validade: 1 ano. Copie a chave (ela aparece uma única vez) e não a envie para ninguém.
2. **cron-job.org:** crie uma conta grátis, em *Settings* ajuste o fuso para `America/Fortaleza` e crie os trabalhos abaixo (*Create cronjob*). Em todos, na aba *Advanced*: método **POST**; cabeçalhos `Authorization: Bearer SUA_CHAVE`, `Accept: application/vnd.github+json` e `Content-Type: application/json`.

| Trabalho | URL | Horários | Corpo (*Request body*) |
|---|---|---|---|
| Resumo 05:30 | `https://api.github.com/repos/JoaoPedroP/Clima-72/actions/workflows/daily-report.yml/dispatches` | todo dia 05:28 | `{"ref":"main","inputs":{"auto":"1"}}` |
| Atualizações | `https://api.github.com/repos/JoaoPedroP/Clima-72/actions/workflows/updates.yml/dispatches` | todo dia 11:28, 17:28 e 23:28 | `{"ref":"main","inputs":{"auto":"1"}}` |
| Alertas (opcional) | `https://api.github.com/repos/JoaoPedroP/Clima-72/actions/workflows/severe-alerts.yml/dispatches` | a cada 3 horas | `{"ref":"main"}` |

3. **Teste:** use *Test run* no cron-job.org. A resposta certa é **204**. Em Actions aparece uma execução chamada "Envio automático"; fora do horário ela não envia (aguarda só até 3 h antes do horário), então teste perto do horário ou confira apenas o 204.

Se a chave vencer ou for apagada, os envios voltam a depender só do agendador do GitHub (com atrasos). Para revogar: GitHub → Settings → Developer settings → Personal access tokens.

## Resumo pluviométrico (página restrita)

Página **/pluviometria.html**: escolha a planilha de precipitação do dia (.xlsx), confira a prévia e toque em **Enviar no Telegram**. A mensagem vai para os mesmos contatos do clima.

- A planilha é lida **no próprio aparelho** (abas `bdPrecipitação`, `Base` e `Média Histórica`); nenhum dado vai para servidores. Só o texto do resumo segue para o GitHub Actions, que envia ao Telegram (workflow `pluvio.yml`).
- O resumo traz: média do dia e pontos com chuva; acumulado de 7 dias, do mês (comparado à média histórica do mês) e do ano (comparado ao esperado até a data); pontos com mais chuva no mês e no ano; pontos sem leitura ("-" na aba Base, fora das contas).
- **Acesso:** cada aparelho usa a sua chave do GitHub, guardada só nele. Crie uma chave por aparelho (celular, notebook) do mesmo jeito da chave do cron-job.org: *Fine-grained token*, **Only select repositories → Clima-72**, **Actions: Read and write**. Na página, cole a chave e toque em **Conectar**. Para tirar o acesso de um aparelho, apague a chave dele no GitHub (ou use "Desconectar" no próprio aparelho).
- Sem a chave, a página abre mas não envia nada.
