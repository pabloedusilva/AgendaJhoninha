import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import Toast, { ToastProps } from './Toast';

interface ToastContainerProps {
  toasts: Omit<ToastProps, 'onClose'>[];
  onClose: (id: string) => void;
}

const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onClose }) => {
  const [portalElement, setPortalElement] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const ensureOnTop = () => {
      // Cria ou reutiliza um elemento dedicado para notificações
      let element = document.getElementById('toast-portal-root');
      if (!element) {
        element = document.createElement('div');
        element.id = 'toast-portal-root';
      }
      
      // Remove e re-adiciona ao body para garantir que seja o ÚLTIMO elemento
      if (element.parentNode) {
        element.parentNode.removeChild(element);
      }
      
      // Estilo inline para garantir que fique por cima
      element.style.position = 'fixed';
      element.style.top = '0';
      element.style.left = '0';
      element.style.width = '100%';
      element.style.height = '100%';
      element.style.pointerEvents = 'none';
      element.style.zIndex = '2147483647';
      
      document.body.appendChild(element);
      setPortalElement(element);
    };

    ensureOnTop();
    
    // Força re-posicionamento após um breve delay para garantir que fique após modais
    const timer = setTimeout(ensureOnTop, 50);
    
    return () => clearTimeout(timer);
  }, [toasts.length]);

  if (!portalElement) return null;

  return createPortal(
    <div className="toast-container">
      {toasts.map((toast) => (
        <Toast key={toast.id} {...toast} onClose={onClose} />
      ))}
    </div>,
    portalElement
  );
};

export default ToastContainer;
