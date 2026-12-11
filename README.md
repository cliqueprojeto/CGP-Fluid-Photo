# GCP-Prisma

Editor e visualizador de imagens premium, com a identidade visual do Omarchy.
Desenvolvido por **Bruno Albertini** — [Gestão Cultural Pro](https://gestaoculturalpro.com.br).

![GCP-Prisma](docs/screenshot.png)

## O que faz

- **Visualizador e galeria**: abre pelo "Abrir com" do gerenciador de arquivos (a pasta inteira vira a galeria), importa pastas e imagens, apresentação de slides, folha de contatos e informações do arquivo.
- **Ajustes**: exposição, brilho, contraste, realces, sombras, brancos, pretos, temperatura, matiz, saturação, vibração, tom, clareza, nitidez, desfoque, vinheta, granulação e esmaecer, com prévia ao vivo, comparação com o original e aprimoramento automático.
- **20 filtros** com intensidade ajustável.
- **Corte e ângulo de precisão**: proporções prontas (1:1, 4:5, 16:9, A4, foto 3×4, 10×15, story, capa…), endireitar em passos de 0,1° (com detecção automática da inclinação), medidas exatas em pixels, grade de terços ou áurea, girar, espelhar e redimensionar.
- **Desenho**: caneta, marca-texto, linha, seta, retângulo, elipse, texto, numeração, desfocar, pixelizar, destaque e conta-gotas, com camadas editáveis.
- **Figurinhas**: selos, comemorações, redes sociais, avisos, balões, formas, setas, molduras, ícones e todos os emojis, em pt/en/es.
- **Remoção inteligente**: fundo (BiRefNet), pessoas (MODNet), objetos por clique (SlimSAM) com preenchimento (LaMa), fundo de assinaturas e carimbos, varinha mágica e cor única. O resultado é composto só dentro da máscara (o resto da foto fica idêntico) e sai como **PNG transparente**. Pincéis de apagar/restaurar refinam a borda.
- **IA multi-modelo**: Gemini, OpenAI, Anthropic, OpenRouter, xAI, Mistral, Groq, Ollama, remove.bg e Photoroom. Ao testar uma chave, o app lista os modelos, testa visão e ferramentas, mede o tempo e escolhe o melhor. O **Assistente** vê a imagem e controla o app inteiro por comandos em linguagem natural.
- **IA local**: sem chave nenhuma, recorte de fundo, seleção por clique e preenchimento rodam no próprio computador (modelos baixados uma vez).
- **Impressão**: A4, A3, A5, A6, Carta, Ofício, fotos 10×15 a 20×30, várias por página, fotos 3×4 de documento, folha de contatos, cores/cinza/P&B, margens, marcas de corte e legenda; imprime, gera PDF ou exporta a página.
- **Exportar**: PNG, JPG, WebP, AVIF, BMP, TIFF, ICO, SVG e PDF. O original nunca é alterado.
- **Área de transferência**: copiar e colar imagens (colar no editor cria uma camada móvel).
- **Temas**: Omarchy (segue o tema do sistema ao vivo) e mais 13 temas, cada um com versão clara e escura. Os cantos seguem o arredondamento das janelas do Hyprland.
- **Idiomas**: português, inglês e espanhol, detectados pelo sistema.

## Instalar no Omarchy

Baixe `Instalar-GCP-Prisma` e dê dois cliques nele no Files. O instalador coloca o app em
`~/.local/share/gcp-prisma`, cria o comando `gcp-prisma` e registra o atalho no menu de
aplicativos (categoria **Gráficos**). Se o Electron não estiver instalado, ele abre um terminal
para instalá-lo com `omarchy-pkg-add electron`.

No terminal: `bash GCP-Prisma-1.0.0.run`. Para remover: `~/.local/share/gcp-prisma/uninstall.sh`.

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
