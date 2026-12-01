# Restaurante Vitória • Cardápio Digital

Site estático do Restaurante Vitória com cardápio digital, personalização de pratos, carrinho persistente e finalização de pedido pelo WhatsApp.

## Objetivo

Oferecer um cardápio digital claro e responsivo para que o cliente possa consultar produtos, filtrar categorias, personalizar itens, montar o carrinho e enviar o pedido pelo WhatsApp. A confirmação do pedido é feita pelo restaurante na conversa do WhatsApp; o site não declara confirmação automática.

## Tecnologias utilizadas

- **HTML5** — estrutura semântica, metadados e SEO/Open Graph.
- **CSS3** — layout responsivo, tema visual, animações e acessibilidade.
- **JavaScript puro** — renderização do cardápio, filtros, modal de personalização, carrinho, checkout e montagem da mensagem do WhatsApp.
- **PWA** — `manifest.webmanifest` e `sw.js` para instalação e cache básico offline.
- **GitHub Pages** — hospedagem estática do projeto.

## Estrutura de diretórios

Estrutura principal identificada no projeto (outros arquivos/diretórios necessários podem existir e devem ser preservados):

```text
restaurante-vitoria/
├── .github/                  # configurações do repositório (se aplicável)
├── assets/
│   ├── css/
│   │   └── style.css         # estilos globais
│   ├── icons/
│   │   ├── apple-touch-icon.png
│   │   └── favicon.png
│   ├── images/
│   │   ├── logo.png
│   │   ├── hero.webp
│   │   ├── adicionais/       # imagens de adicionais (quando organizadas)
│   │   ├── executivos/       # imagens de pratos executivos (quando organizadas)
│   │   └── porcoes/          # imagens de porções (quando organizadas)
│   └── js/
│       ├── products.js       # cadastro centralizado de produtos e CONFIG
│       ├── cart.js           # estado do carrinho e LocalStorage
│       ├── checkout.js       # formulário, revisão e mensagem WhatsApp
│       └── main.js           # renderização, filtros, modal e UI
├── CNAME                     # domínio personalizado do GitHub Pages
├── favicon.png
├── index.html
├── manifest.webmanifest
├── README.md
└── sw.js
```

## Organização das imagens dos produtos

- As imagens do site ficam em `assets/images/`.
- `logo.png` e `hero.webp` permanecem na raiz de `assets/images/`.
- As imagens de produtos podem ser organizadas por categoria em `executivos/`, `adicionais/` e `porcoes/`.
- Use nomes padronizados: minúsculas, sem espaços e sem acentos.
- Cada produto deve apontar para o caminho exato da imagem cadastrado em `assets/js/products.js`.
- Evite duplicação desnecessária. Ao mover/renomear arquivos, atualize todas as referências no código.
- Não publique imagem incorreta de produto. Se a foto correta não estiver disponível, mantenha o item pendente de substituição até validação visual.

**Observação sobre imagens recortadas de referência:** existem recortes feitos a partir de uma imagem de referência do cardápio. Eles preservam o prato correspondente, mas a resolução pode ser limitada pela origem. Para qualidade final profissional, recomenda-se substituir por fotografias originais dos pratos, mantendo nomes/caminhos ou atualizando as referências em `products.js`.

## Como cadastrar e atualizar produtos

Os produtos são cadastrados no array `PRODUCTS`, em `assets/js/products.js`. Campos usados/esperados:

- `id`: identificador único.
- `name`: nome do produto.
- `category`: categoria (`executivos`, `porcoes`, `adicionais`).
- `price`: preço numérico.
- `image`: caminho da imagem.
- `alt`: texto alternativo.
- `description`: descrição.
- `available`: disponibilidade (recomendado).
- `options`: opções obrigatórias quando aplicável (ex.: Carne/Frango).

Exemplo:

```js
{
  id: "file-frango",
  name: "Filé de Frango",
  category: "executivos",
  price: 18.0,
  image: "assets/images/file-frango.webp",
  alt: "Prato executivo com filé de frango grelhado, arroz e salada",
  description: "Filé de frango grelhado, arroz, feijão, batata frita e salada.",
  available: true
}
```

> Ajuste o caminho da imagem conforme a organização real da pasta `assets/images/`.

## Como alterar preços

Altere o campo `price` do produto correspondente em `assets/js/products.js`. Use apenas valores aprovados comercialmente. Os totais do carrinho e a mensagem enviada ao WhatsApp são calculados a partir desses valores.

## Funcionamento do carrinho de compras

- O cliente adiciona itens pelo cardápio/modal.
- Pode ajustar quantidades, remover itens e incluir adicionais/observações quando disponíveis.
- O carrinho é persistido no navegador via `localStorage` (chave `restaurante-vitoria-cart-v1`).
- O total é recalculado automaticamente.

## Integração com WhatsApp

A configuração do WhatsApp fica centralizada no objeto `CONFIG` em `assets/js/products.js`:

- `whatsappNumber`
- `whatsappDisplay`
- `whatsappUrl`

O checkout monta a mensagem com os dados do pedido (cliente, itens, quantidades, adicionais, observações, tipo de pedido, endereço, pagamento, troco quando aplicável e total) e abre o WhatsApp com a mensagem formatada. A confirmação final ocorre no atendimento pelo WhatsApp.

## Como executar o projeto localmente

Não há build nem dependências obrigatórias. Para testar localmente, use um servidor estático:

```bash
# Python
python -m http.server 8000
```

Depois, acesse `http://localhost:8000`.

Também é possível abrir `index.html` diretamente, mas o servidor local é recomendado para testar comportamento próximo ao publicado.

## Como publicar e atualizar pelo GitHub

1. Verifique o estado e o remoto:
   ```bash
   git status
   git branch
   git remote -v
   ```
2. Adicione apenas arquivos necessários:
   ```bash
   git add <arquivos>
   ```
3. Crie commit descritivo:
   ```bash
   git commit -m "docs: atualiza e consolida documentação do projeto"
   ```
4. Envie para a branch correta (após validar segurança):
   ```bash
   git push origin main
   ```

**Cuidados obrigatórios:** não usar `git push --force`, não usar `git reset --hard` e não descartar alterações locais. Se houver alterações remotas pendentes, conflito ou risco de perda de dados, interromper e revisar antes do push.

## Configuração do domínio personalizado

- O projeto possui arquivo `CNAME` na raiz para domínio personalizado.
- Publicação configurada para GitHub Pages na branch `main`, diretório raiz (`/`).
- DNS: criar/ajustar registro `CNAME` do subdomínio para `sandronsk1977-creator.github.io`.
- Após propagação, ativar **Enforce HTTPS** em *Settings → Pages* no GitHub.

## Service Worker e PWA

- `manifest.webmanifest`: define nome, ícones, cores e comportamento de instalação.
- `sw.js`: realiza cache básico de arquivos estáticos para suporte offline simples.
- Ao alterar arquivos cacheados (CSS, JS, imagens principais), atualizar a versão do cache em `sw.js` para evitar conteúdo antigo no navegador.

## Orientações para manutenção futura

- Centralize alterações de produtos, preços e WhatsApp em `assets/js/products.js`.
- Valide visualmente cada imagem antes de associá-la a um produto.
- Após mudanças, teste: carregamento de imagens, filtros, modal, carrinho, checkout, mensagem WhatsApp e responsividade.
- Preserve funcionalidades existentes e o histórico Git.
- Documente mudanças relevantes e use commits descritivos.
