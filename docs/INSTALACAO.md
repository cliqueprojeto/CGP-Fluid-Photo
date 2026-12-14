# Guia de instalação do GCP-Fluid Mídia

🇧🇷 Português · [🇺🇸 English](#-english) · [🇪🇸 Español](#-español)

Instalar leva cerca de um minuto. Na **primeira vez**, Windows, macOS e Android podem mostrar um aviso de segurança. Este guia mostra, com imagens, exatamente onde clicar.

- [Por que aparece um aviso? (e por que o app é seguro)](#-por-que-aparece-um-aviso)
- [Windows 10 e 11](#-windows-10-e-11)
- [macOS (Apple Silicon e Intel)](#-macos-apple-silicon-e-intel)
- [Android](#-android)
- [Linux](#-linux)
- [Abrir fotos, vídeos e músicas direto no GCP-Fluid](#-abrir-arquivos-com-o-gcp-fluid)

---

## 🛡️ Por que aparece um aviso?

O GCP-Fluid Mídia é **gratuito e de código aberto**. Windows, macOS e Android mostram esse aviso para qualquer programa baixado fora das lojas oficiais quando o desenvolvedor **não está inscrito nos programas pagos de assinatura**. A Apple cobra uma anuidade de desenvolvedor, e os certificados de assinatura para Windows custam centenas de dólares por ano.

Para manter o app **100% gratuito**, escolhemos não repassar esse custo a ninguém. O aviso **não quer dizer** que o arquivo tem problema. Quer dizer só que o sistema ainda não conhece quem publicou o programa.

**Como você pode confiar:**

| | |
|---|---|
| 🔓 **Código aberto** | Todo o código está [neste repositório](https://github.com/cliqueprojeto/GCP-Fluid-Midia) e qualquer pessoa pode ler, revisar e compilar. |
| 🏗️ **Instaladores gerados em público** | Cada instalador é gerado automaticamente pelo [GitHub Actions](https://github.com/cliqueprojeto/GCP-Fluid-Midia/actions) a partir do código publicado, com o registro completo visível para todos. |
| 🔢 **Soma de verificação** | O arquivo `SHA256SUMS`, na [página da versão](https://github.com/cliqueprojeto/GCP-Fluid-Midia/releases/latest), permite conferir que o arquivo baixado é exatamente o publicado. As atualizações automáticas fazem essa conferência sozinhas. |
| 🔒 **Suas mídias ficam com você** | Fotos, vídeos e músicas são processados no próprio aparelho. Nada é enviado para servidores, a não ser quando você mesmo usa um recurso on-line (como buscar letras ou a IA na nuvem com a sua chave). |
| 📱 **APK assinado** | O app Android é assinado com a chave oficial do projeto, e as atualizações só são aceitas com a mesma assinatura. |

> Baixe sempre pela [página oficial de versões](https://github.com/cliqueprojeto/GCP-Fluid-Midia/releases/latest). Cópias de outros sites podem ter sido alteradas.

<details>
<summary><b>Quero conferir o arquivo baixado (opcional)</b></summary>

```bash
# Windows (PowerShell)
Get-FileHash .\GCP-Fluid-Midia-Setup-*.exe -Algorithm SHA256

# macOS
shasum -a 256 GCP-Fluid-Midia-*.dmg

# Linux
sha256sum GCP-Fluid-Midia-*
```

Compare o resultado com a linha correspondente do `SHA256SUMS`. Você também pode enviar o arquivo para uma análise antivírus on-line antes de instalar.
</details>

---

## 🪟 Windows 10 e 11

1. Baixe `GCP-Fluid-Midia-Setup-x.y.z-x64.exe` e dê dois cliques.
2. Se aparecer a tela azul **"O Windows protegeu o computador"**, clique em **Mais informações**:

   ![Clique em Mais informações](instalacao/windows-1.svg)

3. Clique em **Executar assim mesmo** e siga o instalador normalmente:

   ![Clique em Executar assim mesmo](instalacao/windows-2.svg)

<details>
<summary><b>O antivírus apagou ou bloqueou o instalador</b></summary>

Programas novos e sem assinatura às vezes são colocados em quarentena por precaução. Se você baixou da página oficial:

1. Abra **Segurança do Windows → Proteção contra vírus e ameaças → Histórico de proteção**.
2. Abra o item do GCP-Fluid e escolha **Ações → Permitir no dispositivo** (ou **Restaurar**).

![Permitir no dispositivo](instalacao/windows-3.svg)

3. Baixe e abra o instalador de novo.
</details>

<details>
<summary><b>Aparece "O Controle Inteligente de Aplicativos bloqueou…" (Windows 11)</b></summary>

O **Controle Inteligente de Aplicativos** (Smart App Control) só aceita programas assinados e não tem o botão "Executar assim mesmo". Para instalar, vá em **Segurança do Windows → Controle de aplicativos e do navegador → Configurações do Controle Inteligente de Aplicativos** e escolha **Desligado**. Atenção: em algumas versões do Windows 11, depois de desligado, ele só volta reinstalando o sistema. Faça isso apenas se você confia no programa.
</details>

---

## 🍎 macOS (Apple Silicon e Intel)

1. Baixe o `.dmg` certo: **`arm64`** para Macs M1, M2, M3, M4… ou **`x64`** para Macs Intel (menu Apple → Sobre este Mac mostra qual é o seu).
2. Abra o `.dmg` e arraste o **GCP-Fluid Mídia** para a pasta **Aplicativos**.
3. Abra o app. Se aparecer **"não pode ser aberto porque a Apple não pode verificar…"**, clique em **OK**:

   ![Clique em OK](instalacao/mac-1.svg)

4. Abra **Ajustes do Sistema → Privacidade e Segurança**, role até **Segurança** e clique em **Abrir Mesmo Assim**. Confirme com a senha do Mac ou com o Touch ID:

   ![Abrir Mesmo Assim](instalacao/mac-2.svg)

Isso só é preciso **uma vez**. As próximas aberturas e as atualizações automáticas não pedem de novo.

<details>
<summary><b>Aparece "o app está danificado e não pode ser aberto"</b></summary>

Esse aviso vem da marca de quarentena que o navegador coloca em todo arquivo baixado. Abra o **Terminal** (Aplicativos → Utilitários) e rode:

```bash
xattr -cr "/Applications/GCP-Fluid Mídia.app"
```

Depois abra o app normalmente.
</details>

**Permissões de pastas:** na primeira vez em que o app acessar Imagens, Mesa, Documentos, Downloads ou um pendrive, o macOS pergunta se você permite. Clique em **Permitir**. Se negou sem querer, use **Configurações do app → Permissões do macOS → Liberar permissões**.

---

## 🤖 Android

1. No celular ou tablet, baixe [`GCP-Fluid-Midia-Android.apk`](https://github.com/cliqueprojeto/GCP-Fluid-Midia/releases/latest/download/GCP-Fluid-Midia-Android.apk) e toque no arquivo.
2. Na primeira vez, o Android pede para permitir instalar apps do navegador ou do gerenciador de arquivos. Toque em **Configurações**, ligue **Permitir desta fonte**, volte e toque em **Instalar**:

   ![Permitir desta fonte](instalacao/android-1.svg)

3. Se o Play Protect mostrar **"App bloqueado para proteger o dispositivo"** ou **"App não verificado"**, toque em **Mais detalhes → Instalar mesmo assim**:

   ![Instalar mesmo assim](instalacao/android-2.svg)

4. Ao abrir, permita o acesso a **fotos, vídeos e músicas**: é assim que a galeria se monta sozinha.

No **Chromebook**, ligue antes a depuração de apps Android (ADB) nas opções de desenvolvedor do ChromeOS.

---

## 🐧 Linux

| Sistema | Arquivo | Como instalar |
|---|---|---|
| Debian, Ubuntu, Mint, Pop!_OS | `.deb` | Dois cliques → **Instalar** na loja de aplicativos |
| Fedora, openSUSE, RHEL | `.rpm` | Dois cliques → **Instalar** |
| Arch, BigLinux, Manjaro | `.pkg.tar.zst` | Dois cliques no gerenciador de pacotes ou `sudo pacman -U` |
| Arch, BigLinux, Omarchy e outros | `.tar.gz` | Descompacte e rode `install.sh` (só para o seu usuário, sem senha) |
| Qualquer Linux | `.AppImage` | Marque como executável e dê dois cliques |

O **AppImage** precisa ser marcado como programa uma vez: botão direito → **Propriedades → Permissões → Permitir executar o arquivo como programa**:

![Permitir executar como programa](instalacao/linux-1.svg)

Algumas lojas de aplicativos avisam que o pacote é "de terceiros". É o mesmo caso dos outros sistemas: o app não está na loja da distribuição. Clique em **Instalar** para continuar.

---

## 📂 Abrir arquivos com o GCP-Fluid

Para que um duplo clique em fotos, fotos RAW, vídeos e músicas já abra no GCP-Fluid, use **Configurações → Abrir arquivos com o GCP-Fluid → Tornar padrão**.

- **Linux:** a associação é feita automaticamente.
- **macOS:** o app tenta assumir os formatos sozinho. Se algum formato continuar abrindo em outro app, use **Obter Informações → Abrir com → Alterar Tudo…**.
- **Windows:** o app se registra e abre a página **Aplicativos padrão**, onde você confirma com **Definir padrão**. Por segurança, o Windows exige essa confirmação da própria pessoa.
- **Android:** ao abrir um arquivo, escolha **GCP-Fluid Mídia → Sempre**.

---

## 🇺🇸 English

On first launch, Windows, macOS and Android may show a security warning. **GCP-Fluid Mídia is free and open source.** The warning appears because the developer is not enrolled in the paid code-signing programs of Microsoft and Apple. We keep the app 100% free instead of passing that yearly cost on. The warning does not mean anything is wrong with the file. The whole source code is public, every installer is built in public by GitHub Actions from that code, and `SHA256SUMS` lets you verify each download.

- **Windows:** **More info → Run anyway**. If the antivirus quarantined the installer: Windows Security → Virus & threat protection → Protection history → **Allow on device**.
- **macOS:** open the app, click **OK**, then go to **System Settings → Privacy & Security → Open Anyway** and confirm. If you see "is damaged", run `xattr -cr "/Applications/GCP-Fluid Mídia.app"` in Terminal.
- **Android:** allow **Install unknown apps** for your browser or files app. If Play Protect warns, tap **More details → Install anyway**.
- **Linux:** AppImage needs **Properties → Permissions → Allow executing file as program**. The `.deb`, `.rpm` and `.pkg` packages open in your software center.
- **Default app:** Settings → **Open files with GCP-Fluid → Make default**.

## 🇪🇸 Español

En el primer uso, Windows, macOS y Android pueden mostrar un aviso de seguridad. **GCP-Fluid Mídia es gratuito y de código abierto.** El aviso aparece porque el desarrollador no está inscrito en los programas de firma de pago de Microsoft y Apple. Preferimos mantener la app 100% gratuita en lugar de trasladar ese costo anual. El aviso no significa que el archivo tenga ningún problema. Todo el código es público, cada instalador se genera en público con GitHub Actions a partir de ese código, y `SHA256SUMS` permite verificar cada descarga.

- **Windows:** **Más información → Ejecutar de todas formas**. Si el antivirus puso el instalador en cuarentena: Seguridad de Windows → Protección antivirus → Historial de protección → **Permitir en el dispositivo**.
- **macOS:** abre la app, haz clic en **OK** y ve a **Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente**. Si aparece "está dañada", ejecuta `xattr -cr "/Applications/GCP-Fluid Mídia.app"` en la Terminal.
- **Android:** permite **Instalar apps desconocidas** para tu navegador o gestor de archivos. Si Play Protect avisa, toca **Más detalles → Instalar de todas formas**.
- **Linux:** el AppImage necesita **Propiedades → Permisos → Permitir ejecutar como programa**. Los paquetes `.deb`, `.rpm` y `.pkg` se abren en el centro de software.
- **App predeterminada:** Configuración → **Abrir archivos con GCP-Fluid → Hacer predeterminado**.
