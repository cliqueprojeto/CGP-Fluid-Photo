# GCP-Fluid Photo

Editor e visualizador de imagens premium, com a identidade visual do Omarchy.
Desenvolvido por **Bruno Albertini** — [Gestão Cultural Pro](https://gestaoculturalpro.com.br).

![GCP-Fluid Photo](docs/screenshot.png)

## O que faz

- **Visualizador e galeria**: abre pelo "Abrir com" do gerenciador de arquivos (a pasta inteira vira a galeria), importa pastas e imagens, apresentação de slides, folha de contatos e informações do arquivo. Marque várias fotos (círculo no canto, Ctrl+A, Shift para intervalo) para imprimir, montar folha de contatos ou colagem só com elas.
- **Ajustes**: exposição, brilho, contraste, realces, sombras, brancos, pretos, temperatura, matiz, saturação, vibração, tom, clareza, nitidez, desfoque, vinheta, granulação e esmaecer, com prévia ao vivo, comparação com o original e aprimoramento automático.
- **Dois modos de edição**: *Simples*, com ajustes diretos, e *Revelação*, para quem precisa de controle fotográfico: histograma com aviso de cortes, balanço de branco com conta-gotas e predefinições de luz, curva de tons por regiões ou por pontos (RGB, R, G, B), mixer de cores por faixa (matiz, saturação e luminância), preto e branco com mistura por cor, gradação de cores em sombras, meios-tons, realces e global, textura, clareza, remover névoa, nitidez com raio/detalhe/máscara, redução de ruído, vinheta e granulação completas, ajustes locais com gradiente linear, radial e pincel, comparação antes/depois (dividida ou lado a lado), copiar e colar a revelação entre fotos e 18 predefinições com intensidade de 0 a 200%, além das suas.
- **85 filtros** com intensidade ajustável, em categorias que se combinam e limpam com um clique: essenciais, cinema, vintage, monocromático, emulações de negativo colorido, diapositivo, filme P&B, filme de cinema, instantâneo, Lomo, negativos e HQ. (Os nomes de filmes pertencem aos fabricantes; os efeitos são emulações inspiradas.)
- **Colagens e revistas em quadrinhos**: de 1 a 20 fotos por página, 10 famílias de disposição (grade, destaque, faixas, mosaico, revista, página de HQ com cortes inclinados, diagonal, espalhadas, círculos e colmeia) com divisórias arrastáveis, 16 designs prontos, espaçamento, margem, cantos, borda, sombra, molduras (nanquim, instantânea, fita, película, neon), 8 tipos de fundo e efeito por quadro. Várias páginas por projeto, modelos salvos com nome e exportação em PDF, CBZ (leitores de quadrinhos) ou imagens.
- **HQ em qualquer foto**: balões de fala, pensamento, grito, sussurro, recordatório, rádio, arredondado e berro, com rabicho arrastável e texto que se ajusta; 20 onomatopeias; 14 estilos de letreiro (título de HQ, meme, capa de revista, manchete, convite, neon, pichação, carimbo, retrô…) com contorno, profundidade 3D, degradê e inclinação; fontes de quadrinhos e cartaz incluídas no app.
- **Corte e ângulo de precisão**: proporções prontas (1:1, 4:5, 16:9, A4, foto 3×4, 10×15, story, capa…), endireitar em passos de 0,1° (com detecção automática da inclinação), medidas exatas em pixels, grade de terços ou áurea, girar, espelhar e redimensionar.
- **Desenho**: caneta, marca-texto, linha, seta, retângulo, elipse, texto, numeração, desfocar, pixelizar, destaque e conta-gotas, com camadas editáveis.
- **Figurinhas**: selos, comemorações, redes sociais, avisos, balões, formas, setas, molduras, ícones e todos os emojis, em pt/en/es.
- **Remoção inteligente**: fundo (BiRefNet), pessoas (MODNet), objetos por clique (SlimSAM) com preenchimento (LaMa), fundo de assinaturas e carimbos, varinha mágica e remoção por cor com amostra ao vivo (só a área ligada ao clique ou a foto toda, várias cores, limpeza do reflexo). Objetos detectados podem ser marcados com um clique e apagados com Del. O resultado é composto só dentro da máscara (o resto da foto fica idêntico) e sai como **PNG transparente**. Pincéis de apagar/restaurar refinam a borda.
- **IA multi-modelo**: Gemini, OpenAI, Anthropic, OpenRouter, xAI, Mistral, Groq, Ollama, remove.bg e Photoroom. Ao testar uma chave, o app lista os modelos, testa visão e ferramentas, mede o tempo e escolhe o melhor. O **Assistente** vê a imagem e controla o app inteiro por comandos em linguagem natural.
- **Onde a IA processa**: com uma chave de API configurada, o app usa a nuvem e não pede para baixar nada; sem chave, recorte de fundo, seleção por clique e preenchimento rodam no próprio computador (modelos baixados uma vez, só quando você escolhe). Dá para fixar Nuvem ou Neste computador nas Configurações. Todo processamento pode ser cancelado, e o app fecha mesmo no meio de um.
- **Impressão**: A4, A3, A5, A6, Carta, Ofício, fotos 10×15 a 20×30, várias por página, fotos 3×4 de documento, folha de contatos, cores/cinza/P&B, margens, marcas de corte e legenda; imprime a foto aberta, as marcadas ou a pasta toda (inclusive pelo botão Imprimir do visualizador), gera PDF ou exporta a página.
- **Exportar**: PNG, JPG, WebP, AVIF, BMP, TIFF, ICO, SVG e PDF. O original nunca é alterado.
- **Área de transferência**: copiar e colar imagens (colar no editor cria uma camada móvel).
- **Temas**: Omarchy (segue o tema do sistema ao vivo) e mais 13 temas, cada um com versão clara e escura. Os cantos seguem o arredondamento das janelas do Hyprland.
- **Idiomas**: português, inglês e espanhol, detectados pelo sistema.

## Instalar no Omarchy

Baixe `Instalar-GCP-Fluid-Photo` e dê dois cliques nele no Files. O instalador coloca o app em
`~/.local/share/gcp-fluid-photo`, cria o comando `gcp-fluid-photo` e registra o atalho no menu de
aplicativos (categoria **Gráficos**). Se o Electron não estiver instalado, ele abre um terminal
para instalá-lo com `omarchy-pkg-add electron`.

No terminal: `bash GCP-Fluid-Photo-1.1.0.run`. Para remover: `~/.local/share/gcp-fluid-photo/uninstall.sh`.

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

O app usa o Electron do sistema, sem `node_modules`. As bibliotecas da IA local
(transformers.js e ONNX Runtime Web) estão em `src/vendor` com suas licenças.

## Licença

MIT. Modelos abertos: BiRefNet (MIT), MODNet, SlimSAM e LaMa (Apache-2.0).
