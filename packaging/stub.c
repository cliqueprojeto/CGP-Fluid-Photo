/*
 * Instalador de dois cliques do GCP-Fluid Photo.
 *
 * Este executável leva o aplicativo anexado ao próprio final:
 *   [este programa][pacote tar.gz][8 bytes: início do pacote][8 bytes: "GCPPRSM1"]
 * Aberto pelo gerenciador de arquivos, ele extrai o pacote numa pasta temporária
 * e roda o install.sh de dentro dela. Um executável ELF é aberto com duplo clique
 * pelo Files (Folio), ao contrário de um script, que abriria no editor.
 */
#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/wait.h>

static const char MAGIC[8] = {'G', 'C', 'P', 'P', 'R', 'S', 'M', '1'};

static void notify(const char *msg) {
  pid_t p = fork();
  if (p == 0) {
    execlp("notify-send", "notify-send", "-a", "GCP-Fluid Photo", "GCP-Fluid Photo", msg, (char *)NULL);
    _exit(127);
  }
  if (p > 0) waitpid(p, NULL, 0);
}

static int fail(const char *msg) {
  fprintf(stderr, "GCP-Fluid Photo: %s\n", msg);
  notify(msg);
  return 1;
}

int main(int argc, char **argv) {
  char self[4096];
  ssize_t n = readlink("/proc/self/exe", self, sizeof self - 1);
  if (n <= 0) return fail("não foi possível localizar o instalador");
  self[n] = 0;

  FILE *f = fopen(self, "rb");
  if (!f) return fail("não foi possível ler o instalador");
  unsigned char tail[16];
  if (fseeko(f, -16, SEEK_END) != 0 || fread(tail, 1, 16, f) != 16 || memcmp(tail + 8, MAGIC, 8) != 0) {
    fclose(f);
    return fail("instalador incompleto ou corrompido; baixe-o de novo");
  }
  uint64_t start = 0;
  for (int i = 7; i >= 0; i--) start = (start << 8) | tail[i];
  off_t end = ftello(f) - 16;
  if ((off_t)start <= 0 || (off_t)start >= end) { fclose(f); return fail("instalador corrompido"); }

  char dir[] = "/tmp/gcp-fluid-photo-install-XXXXXX";
  if (!mkdtemp(dir)) { fclose(f); return fail("sem espaço temporário para extrair"); }

  /* Extrai com o tar do sistema, lendo o pacote pela entrada padrão. */
  int pipefd[2];
  if (pipe(pipefd) != 0) { fclose(f); return fail("falha ao preparar a extração"); }
  pid_t tar = fork();
  if (tar == 0) {
    dup2(pipefd[0], 0);
    close(pipefd[0]);
    close(pipefd[1]);
    execlp("tar", "tar", "-xzf", "-", "-C", dir, (char *)NULL);
    _exit(127);
  }
  close(pipefd[0]);
  fseeko(f, (off_t)start, SEEK_SET);
  char buf[1 << 16];
  off_t left = end - (off_t)start;
  while (left > 0) {
    size_t want = left > (off_t)sizeof buf ? sizeof buf : (size_t)left;
    size_t got = fread(buf, 1, want, f);
    if (got == 0) break;
    if (write(pipefd[1], buf, got) != (ssize_t)got) break;
    left -= (off_t)got;
  }
  close(pipefd[1]);
  fclose(f);
  int st = 0;
  waitpid(tar, &st, 0);
  if (!WIFEXITED(st) || WEXITSTATUS(st) != 0 || left != 0) return fail("falha ao extrair o aplicativo");

  char script[4200];
  snprintf(script, sizeof script, "%s/gcp-fluid-photo/install.sh", dir);
  notify("Instalando… o app abre sozinho ao terminar.");
  char *args[8] = {"bash", script, NULL};
  int k = 2;
  for (int i = 1; i < argc && k < 7; i++) args[k++] = argv[i];
  args[k] = NULL;
  pid_t inst = fork();
  if (inst == 0) { execvp("bash", args); _exit(127); }
  waitpid(inst, &st, 0);

  /* Limpa a pasta temporária. */
  pid_t rm = fork();
  if (rm == 0) { execlp("rm", "rm", "-rf", dir, (char *)NULL); _exit(127); }
  waitpid(rm, NULL, 0);
  if (!WIFEXITED(st) || WEXITSTATUS(st) != 0) return fail("a instalação não terminou; tente de novo");
  return 0;
}
