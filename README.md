# GCP-Fluid Photo

Editor e visualizador de imagens premium, com a identidade visual do Omarchy.
Desenvolvido por **Bruno Albertini** — [Gestão Cultural Pro](https://gestaoculturalpro.com.br).

![GCP-Fluid Photo](docs/screenshot.png)

## O que faz

- **Visualizador e galeria**: abre pelo "Abrir com" do gerenciador de arquivos (a pasta inteira vira a galeria), importa pastas e imagens, apresentação de slides, folha de contatos e informações do arquivo. Marque várias fotos (círculo no canto, Ctrl+A, Shift para intervalo) para imprimir, montar folha de contatos ou colagem só com elas.
- **Biblioteca organizada**: catálogos com nome (reúnem fotos de qualquer pasta; arraste as fotos para o catálogo na barra lateral), estrelas de 0 a 5, bandeira de escolhida ou rejeitada, rótulos de cor e legenda própria em cada foto, com as coleções automáticas *Escolhidas* e *Com estrelas*. Quatro visões: grade, mosaico na proporção real, lista com detalhes (legenda editável ali mesmo) e comparação de 2 a 4 fotos lado a lado. Filtro por estrelas, bandeira, cor e busca por nome ou legenda. As marcações nunca alteram os arquivos.
- **Ajustes**: exposição, brilho, contraste, realces, sombras, brancos, pretos, temperatura, matiz, saturação, vibração, tom, clareza, nitidez, desfoque, vinheta, granulação e esmaecer, com prévia ao vivo, comparação com o original e aprimoramento automático.
- **Dois modos de edição**: *Simples*, com ajustes diretos, e *Revelação*, para quem precisa de controle fotográfico: histograma com aviso de cortes, balanço de branco com conta-gotas e predefinições de luz, curva de tons por regiões ou por pontos (RGB, R, G, B), mixer de cores por faixa (matiz, saturação e luminância), preto e branco com mistura por cor, gradação de cores em sombras, meios-tons, realces e global, textura, clareza, remover névoa, nitidez com raio/detalhe/máscara, redução de ruído, vinheta e granulação completas, ajustes locais com gradiente linear, radial e pincel, comparação antes/depois (dividida ou lado a lado), copiar e colar a revelação entre fotos e 18 predefinições com intensidade de 0 a 200%, além das suas.
- **Máscaras na Revelação**: objeto (clique), descrever com palavras, assunto, céu, fundo e pessoas, feitas pela IA na nuvem, e mais pincel, linear, radial, luminância e cor. Cada máscara soma, subtrai ou cruza partes, pode ser invertida, renomeada e recalculada, e recebe seus próprios ajustes; pinceis com traço suavizado que aproveitam todos os pontos do movimento do mouse.
- **85 filtros** com intensidade ajustável, em categorias que se combinam e limpam com um clique: essenciais, cinema, vintage, monocromático, emulações de negativo colorido, diapositivo, filme P&B, filme de cinema, instantâneo, Lomo, negativos e HQ. (Os nomes de filmes pertencem aos fabricantes; os efeitos são emulações inspiradas.)
- **Colagens e revistas em quadrinhos**: de 1 a 60 fotos por página, 13 famílias de disposição (grade, destaque, faixas, mosaico, revista, página de HQ com cortes inclinados, diagonal, espalhadas, círculos, colmeia, parede de fotos em mosaico, varal com prendedores e coração) com divisórias arrastáveis, 20 designs prontos, espaçamento, margem, cantos, borda, sombra, molduras (nanquim, instantânea, fita, película, neon), 8 tipos de fundo e efeito por quadro. Várias páginas por projeto, modelos salvos com nome e exportação em PDF, CBZ (leitores de quadrinhos) ou imagens. Cada foto pode preencher o quadro ou caber inteira (sem cortar, com fundo desfocado, de cor ou vazio) e ganhar uma legenda escrita por você — nunca o nome do arquivo — em faixa sobre a foto ou à mão no cartão.
- **HQ em qualquer foto**: balões de fala, pensamento, grito, sussurro, recordatório, rádio, arredondado e berro, com rabicho arrastável e texto que se ajusta; 20 onomatopeias; 14 estilos de letreiro (título de HQ, meme, capa de revista, manchete, convite, neon, pichação, carimbo, retrô…) com contorno, profundidade 3D, degradê e inclinação; fontes de quadrinhos e cartaz incluídas no app.
- **Corte e ângulo de precisão**: proporções prontas (1:1, 4:5, 16:9, A4, foto 3×4, 10×15, story, capa…), endireitar em passos de 0,1° (com detecção automática da inclinação), medidas exatas em pixels, grade de terços ou áurea, girar, espelhar e redimensionar.
- **Desenho**: caneta, marca-texto, linha, seta, retângulo, elipse, texto, numeração, desfocar, pixelizar, destaque e conta-gotas, com camadas editáveis.
- **Figurinhas e selos**: selos, comemorações, redes sociais, avisos, balões, formas, setas, molduras, ícones e todos os emojis, em pt/en/es. Os selos aceitam o seu texto (ex.: PROMOÇÃO), 8 formas e qualquer cor, e viram modelos salvos que aparecem primeiro na lista; dois cliques num selo já colocado reabrem o editor.
- **WhatsApp**: botão de envio rápido da foto (barra superior, galeria e botão direito) e figurinhas no formato que o WhatsApp aceita — estáticas (WebP 512×512 com fundo transparente, até 100 KB, margem de 16 px e contorno branco opcional) e **animadas** (WebP animado 512×512, até 500 KB e 10 s, com 11 animações: pulsar, batimento, quicar, balançar, pêndulo, tremer, girar, flutuar, gelatina, piscar e zoom). As figurinhas formam pacotes de 3 a 30, exportados em `.wastickers` com ícone da bandeja 96×96.
- **Gerador de QR Code**: link, texto, Wi-Fi, Pix (cobrança com valor), WhatsApp, cartão de contato, e-mail, telefone, SMS, localização e evento; módulos e cantos em vários estilos, cores com degradê, fundo transparente, logotipo no centro, texto embaixo e aviso quando a combinação de cores pode não ser lida. Sai em PNG, JPG ou SVG (vetor para gráfica), copiado, como imagem nova ou inserido na foto aberta.
- **Remoção inteligente (IA na nuvem)**: fundo, pessoas e objetos por clique ou por pincel, com preenchimento pela IA; a seleção é feita em duas etapas (localiza os objetos e depois contorna cada um, com duas tentativas em paralelo e escolha do melhor contorno) e refinada nas bordas pelas cores da própria foto. Sem IA: preenchimento *sensível ao conteúdo* (reconstrói a área com trechos da própria foto, melhor em texturas como céu, grama, areia e parede), fundo de assinaturas e carimbos, varinha mágica e remoção por cor com amostra ao vivo.
- **IA multi-modelo**: Gemini, OpenAI, Anthropic, OpenRouter, xAI, Mistral, Groq, Ollama, remove.bg e Photoroom. Ao testar uma chave, o app lista os modelos, testa visão e ferramentas, mede o tempo e escolhe o melhor. O **Assistente** vê a imagem e controla o app inteiro por comandos em linguagem natural.
- **Onde a IA processa**: só na nuvem, com a chave de API que você configurar (nada é baixado para o computador). As ferramentas que não usam IA — ajustes, filtros, varinha, remoção por cor, preenchimento sensível ao conteúdo — funcionam sem internet. As chaves ficam guardadas no próprio computador e nunca aparecem na interface.
- **Impressão**: A4, A3, A5, A6, Carta, Ofício, fotos 10×15 a 20×30, várias por página, fotos 3×4 de documento, folha de contatos, cores/cinza/P&B, margens, marcas de corte e legenda; imprime a foto aberta, as marcadas ou a pasta toda (inclusive pelo botão Imprimir do visualizador), gera PDF ou exporta a página.
- **Exportar**: PNG, JPG, WebP, AVIF, BMP, TIFF, ICO, SVG e PDF, escolhidos direto no botão de salvar da barra superior; no PNG, fundo transparente vem marcado. O original nunca é alterado.
- **Área de transferência e zoom**: copiar e colar imagens (colar no editor cria uma camada móvel). Zoom por valor: clique na porcentagem para um controle deslizante que muda a imagem ao vivo.
- **Temas**: Omarchy (segue o tema do sistema ao vivo) e mais 13 temas, cada um com versão clara e escura. Os cantos seguem o arredondamento das janelas do Hyprland.
- **Idiomas**: português, inglês e espanhol, detectados pelo sistema.

## Instalar no Omarchy

Baixe `Instalar-GCP-Fluid-Photo` e dê dois cliques nele no Files. O instalador coloca o app em
`~/.local/share/gcp-fluid-photo`, cria o comando `gcp-fluid-photo` e registra o atalho no menu de
aplicativos (categoria **Gráficos**). Se o Electron não estiver instalado, ele abre um terminal
para instalá-lo com `omarchy-pkg-add electron`.

No terminal: `bash GCP-Fluid-Photo-1.2.0.run`. Para remover: `~/.local/share/gcp-fluid-photo/uninstall.sh`.

## Atalhos

| Tecla | Ação |
| --- | --- |
| Ctrl+O / Ctrl+Shift+O | Abrir imagens / importar pasta |
| Ctrl+S / Ctrl+Shift+S | Salvar cópia ao lado do original / salvar como |
| Ctrl+P | Imprimir |
| Ctrl+C / Ctrl+V | Copiar / colar imagem |
| Ctrl+Z / Ctrl+Shift+Z | Desfazer / refazer |
| Ctrl+J | Assistente |
| G · E · Enter | Galeria · editar · visualizar |
| ← → | Imagem anterior / próxima |
| Espaço | Apresentação |
| F / F11 | Tela cheia |
| 0 · 1 · + · − | Ajustar · tamanho real · zoom |
| \\ | Comparar com o original |
| Y / Shift+Y | Antes e depois lado a lado / dividido (Revelação) |
| J · W · O | Mostrar cortes · conta-gotas de branco · ver máscara (Revelação) |
| Ctrl+Shift+C / Ctrl+Shift+V | Copiar / colar a revelação |
| Ctrl+A · Esc | Marcar todas / limpar marcação (galeria) |
| 0–5 · P · X · U · 6–9 | Estrelas · escolhida · rejeitada · sem bandeira · rótulos de cor (galeria) |
| Alt + rolagem | Zoom da foto dentro do quadro (colagem) |
| C | Cortar |
| V H P M L A R E T N B X S I | Ferramentas de desenho |
| Del | Mover para a lixeira (visualizador) ou excluir objeto (editor) |
| ? / F1 | Todos os atalhos |

## Desenvolvimento

```sh
electron .          # roda a partir do código
node tests/run.mjs  # testes
bash packaging/build-omarchy.sh   # gera dist/
```

O app usa o Electron do sistema, sem `node_modules` e sem bibliotecas de IA embutidas:
toda a IA roda na nuvem pelo processo principal, que guarda as chaves.

## Licença

MIT.
