# Restaurante Vitória — Cardápio Digital e Pedidos Online

Site estático (HTML5, CSS3 e JavaScript puro) com cardápio digital, personalização de pratos, carrinho persistente e finalização de pedido pelo WhatsApp.

## Publicação

- Repositório: https://github.com/sandronsk1977-creator/restaurante-vitoria
- Site: https://restaurantevitoria.projetosdisruptivos.com.br
- Publicação: GitHub Pages, branch `main`, diretório raiz (`/`).
- O arquivo `CNAME` na raiz registra o domínio personalizado.

### DNS necessário no provedor do domínio

Crie/ajuste o registro DNS do subdomínio:

| Tipo | Nome | Valor |
| --- | --- | --- |
| CNAME | `restaurantevitoria` | `sandronsk1977-creator.github.io` |

Após a propagação, marque **Enforce HTTPS** em *Settings → Pages* do repositório.

## Como executar

Não há etapa de build nem dependências. Abra `index.html` no navegador ou sirva a pasta com qualquer servidor estático:

```bash
# Python
python -m http.server 8000

# Node (npx)
npx serve .
```

Acesse `http://localhost:8000`.

## Personalização rápida

| O que alterar | Onde editar |
| --- | --- |
| Nomes, preços, descrições e fotos dos produtos | `assets/js/products.js` (array `PRODUCTS`) |
| Categorias exibidas na navegação | `assets/js/products.js` (array `CATEGORIES`) |
| WhatsApp, cidade, endereço e horário | `assets/js/products.js` (objeto `CONFIG`) |
| Cores, tipografia e layout | `assets/css/style.css` (variáveis no `:root`) |
| Textos institucionais e SEO | `index.html` |

> O endereço e o horário exibidos no rodapé são preenchidos automaticamente a partir de `CONFIG`.

## Estrutura

```
Restaurante Vitoria/
├── index.html
├── favicon.png
├── manifest.webmanifest
├── sw.js
├── README.md
└── assets/
    ├── css/style.css
    ├── js/
    │   ├── products.js   # cadastro centralizado
    │   ├── cart.js       # estado, LocalStorage e painel do carrinho
    │   ├── checkout.js   # formulário, revisão e mensagem do WhatsApp
    │   └── main.js       # renderização, filtros, modal e animações
    ├── icons/
    └── images/           # fotos em WebP + logo em PNG
```

## Fluxo do pedido

1. O cliente filtra o cardápio e seleciona um prato.
2. No modal, escolhe quantidade, opções obrigatórias (quando houver), adicionais e observações.
3. O item entra no carrinho, que fica salvo no `localStorage` (`restaurante-vitoria-cart-v1`).
4. No checkout, informa nome, retirada/entrega, endereço, pagamento (com troco quando aplicável) e observações.
5. A revisão mostra todos os itens e o total calculado.
6. O botão **Enviar pedido pelo WhatsApp** abre `https://wa.me/5562981668576` (equivalente a **+55 (62) 98166-8576**) com a mensagem já formatada.

> Todos os botões de WhatsApp e o envio dos pedidos usam o número definido em `CONFIG.whatsappUrl` em `assets/js/products.js`. Para trocar o destinatário, altere apenas esse arquivo.

**Importante:** o site não afirma que o pedido foi confirmado. A confirmação é feita pelo restaurante na conversa do WhatsApp.

## Fotos

As fotografias gastronômicas foram obtidas no [Unsplash](https://unsplash.com/), convertidas e otimizadas localmente em WebP. Créditos aos fotografadores disponíveis nas páginas originais das imagens. Para usar fotos reais do restaurante, basta substituir os arquivos em `assets/images/` mantendo os mesmos nomes (ou atualizar os caminhos em `products.js`).

## PWA e acessibilidade

- `manifest.webmanifest` + `sw.js` permitem instalação e cache básico offline.
- Navegação por teclado, `aria-*`, foco visível, textos alternativos e respeito a `prefers-reduced-motion`.
- Imagens com `loading="lazy"` (exceto a foto principal) e dimensões declaradas para reduzir mudanças de layout.
