/**
 * Serviço no formato usado pelas telas do painel.
 * A conversão a partir da API fica em hooks/useServices.ts.
 */
export interface Service {
  id: string
  name: string
  description?: string
  price: number // em reais (a API trabalha em centavos)
  duration: number // minutos
  image: string
  active: boolean
}

export interface ServiceFormData {
  name: string
  description: string
  price: string
  duration: string
  image: string
  active: boolean
}
