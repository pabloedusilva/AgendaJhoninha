# Modais Compartilhados

Esta pasta contém componentes de modais reutilizáveis que podem ser usados em toda a dashboard.

## Componentes Disponíveis

### DeleteConfirmModal

Modal de confirmação para ações destrutivas (exclusão de registros).

**Uso:**
```tsx
import { DeleteConfirmModal } from '@/components/ui/modals'

<DeleteConfirmModal
  isOpen={showModal}
  title="Excluir aviso"
  message="Tem certeza que deseja excluir este aviso? Esta ação não pode ser desfeita."
  confirmLabel="Excluir" // opcional, padrão: "Excluir"
  onConfirm={handleDelete}
  onCancel={() => setShowModal(false)}
  isDeleting={isLoading}
/>
```

**Funcionalidades:**
- Fecha com tecla ESC
- Bloqueia fechamento durante exclusão
- Overlay clicável para cancelar
- Botões acessíveis (ARIA)
- Estados de loading

## Padrões

- Use `createPortal` do React DOM
- Adicione atributos ARIA para acessibilidade
- Implemente fechamento com ESC
- Documente props com JSDoc
- Exporte via `index.ts`
