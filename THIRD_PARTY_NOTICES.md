# Avisos de terceiros

O **GCP-Fluid Mídia** é software livre sob a licença **GPL-3.0-or-later** (veja [LICENSE](LICENSE)).
Ele inclui os componentes abaixo, cada um sob a sua própria licença.

## LibRaw (via LibRaw-Wasm)

Revelação de arquivos crus de câmera (DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2 e outros),
compilada para WebAssembly. Arquivos em `src/vendor/libraw/`.

- LibRaw — Copyright © 2008-2026 LibRaw LLC — <https://www.libraw.org>
  Licença: **LGPL-2.1** ou **CDDL-1.0**, à escolha. Aqui usada sob a LGPL-2.1
  (texto em [`licenses/LGPL-2.1.txt`](licenses/LGPL-2.1.txt)).
- LibRaw-Wasm (empacotamento WebAssembly e Worker) — Copyright © ybouane e colaboradores —
  <https://github.com/ybouane/LibRaw-Wasm> — Licença **ISC**
  (texto em [`licenses/ISC-LibRaw-Wasm.txt`](licenses/ISC-LibRaw-Wasm.txt)).
- Inclui Little CMS (lcms2), Copyright © Marti Maria Saguer — Licença **MIT**
  (texto em [`licenses/MIT-lcms2.txt`](licenses/MIT-lcms2.txt)).

O código-fonte correspondente está nos repositórios acima. A versão incluída é a 1.6.0 do pacote `libraw-wasm`.
Você pode trocar os arquivos de `src/vendor/libraw/` por outra compilação compatível.

## Banco de dados do lensfun

Perfis de câmeras e lentes (distorção, vinheta e aberração cromática) usados nas correções de lente,
convertidos para `src/data/lensfun.json` pelo script `tools/lensfun-json.py`.

- Projeto lensfun — <https://lensfun.github.io> — banco de dados sob a licença
  **Creative Commons Atribuição-CompartilhaIgual 3.0 (CC BY-SA 3.0)**
  (texto em [`licenses/CC-BY-SA-3.0.txt`](licenses/CC-BY-SA-3.0.txt)).
- O arquivo convertido continua sob a mesma licença CC BY-SA 3.0.

## Fontes

As fontes em `src/assets/fonts/` são distribuídas sob a **SIL Open Font License 1.1** ou a
**Apache License 2.0**, conforme indicado em [`src/assets/fonts/LICENSES.txt`](src/assets/fonts/LICENSES.txt).

## Electron

O app desktop roda sobre o Electron — Copyright © OpenJS Foundation e colaboradores — Licença **MIT**.
O Chromium e as demais dependências do Electron têm seus avisos em `LICENSES.chromium.html`, incluído nos instaladores.

## Motor de download e conversão (Baixar & Separar, Estúdio de Áudio e Editor de Filmes)

Os instaladores de computador incluem, em `bin/`, dois programas de linha de comando usados
internamente pelo app. Eles não são modificados e podem ser trocados por outras compilações compatíveis.

- **yt-dlp** — <https://github.com/yt-dlp/yt-dlp> — domínio público (**The Unlicense**).
- **FFmpeg** — Copyright © FFmpeg developers — <https://ffmpeg.org> — compilação estática do projeto
  ffmpeg-static (<https://github.com/eugeneware/ffmpeg-static>), sob a **GPL-3.0-or-later** (inclui
  componentes GPL como o libx264). O texto da licença acompanha o binário em `bin/ffmpeg-LICENSE.txt`;
  o código-fonte correspondente está em <https://ffmpeg.org/download.html> e no repositório do ffmpeg-static.
- Separação em 4 partes (voz, bateria, baixo, outros), quando instalada pelo usuário: **Demucs / HTDemucs**
  — Copyright © Meta Platforms, Inc. — <https://github.com/facebookresearch/demucs> — Licença **MIT**.

## Busca de legendas na internet

A busca opcional de legendas no player de vídeo consulta a API pública do **OpenSubtitles.com**
(<https://www.opensubtitles.com>) com a chave de API gratuita informada pelo próprio usuário. As legendas
pertencem aos seus autores e seguem os termos de uso do serviço.
