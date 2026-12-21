# Task Wait

Skill para acompanhar testes, builds e serviços locais no Claude Code. Em vez de estimar a duração de uma tarefa com uma pausa fixa, o assistente pode esperar o processo encerrar ou verificar uma condição concreta.

## Instalação para todos os projetos

No Linux ou macOS, com Git instalado, execute

```bash
mkdir -p "$HOME/.claude/skills"
git clone https://github.com/Sxntoz/task-wait.git "$HOME/.claude/skills/task-wait"
```

Se a pasta `task-wait` já existe, confira o conteúdo antes de instalar. Para atualizar uma cópia clonada deste repositório, use `git -C "$HOME/.claude/skills/task-wait" pull --ff-only`. Se usa `CLAUDE_CONFIG_DIR`, ajuste a pasta de destino.

Abra o Claude Code no projeto desejado e digite `/task-wait status`.

## Exemplos

| Pedido no Claude Code | O que verificar |
| --- | --- |
| `/task-wait status` | Progresso das tarefas em andamento |
| `/task-wait run Execute os testes unitários do projeto` | Saída e resultado do comando |
| `/task-wait watch 12345` | Atividade de um PID já existente |
| `/task-wait ready http://localhost:8080/health --expect status=ok` | Resposta HTTP e campo JSON |
| `/task-wait port 5173` | Disponibilidade de uma porta TCP local |
| `/task-wait file ./dist/index.html` | Existência de um arquivo regular |

Substitua o PID, o endereço e o caminho pelos do seu projeto. Para um PID já iniciado, consulte a tarefa de origem para saber se ela passou ou falhou.

## Utilitário e testes

O utilitário opcional requer Node.js 20 ou mais recente e usa apenas módulos nativos. Os testes também usam Python 3 e uma porta local temporária. Na raiz do repositório, execute

```bash
node scripts/task-wait.mjs --help
node --test tests/task-wait.test.mjs
```

Consulte [SKILL.md](SKILL.md) para conhecer os critérios de espera e os códigos de saída.
