import { Component } from 'react';
import { Notice } from './ui.jsx';

// Mostra o erro na tela em vez de deixar a etapa em branco.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Falha ao renderizar a etapa', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <Notice tone="error">
          <b className="font-semibold">Não foi possível montar esta etapa.</b>
          <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-xs">{String(this.state.error?.message || this.state.error)}</pre>
        </Notice>
        <button type="button" className="btn-ghost self-start" onClick={this.props.onBack}>
          Voltar
        </button>
      </div>
    );
  }
}
