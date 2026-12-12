# Segurança

- Nenhuma senha ou token fica no código. O token do bot e o ID do grupo ficam só em **Settings → Secrets and variables → Actions → Secrets**.
- Se o token do bot vazar: no Telegram, fale com `@BotFather`, envie `/revoke`, escolha o bot e cadastre o novo token no secret `TELEGRAM_BOT_TOKEN`.
- O site é estático (GitHub Pages), não tem login nem banco de dados e só lê dados públicos de clima.

Para relatar uma vulnerabilidade, use **Security → Report a vulnerability** neste repositório (relato privado), não abra uma issue pública.
