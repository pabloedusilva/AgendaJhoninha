import { useState, useEffect, useCallback } from 'react'
import type { Service } from '../types/service.types'
import {
  atualizarServico,
  criarServico,
  desativarServico,
  listarServicos,
  mensagemDeErro,
  type DadosServico,
  type ServicoApi,
} from '../lib/api'
import { SERVICE_IMAGES } from '../constants/serviceImages'

function paraServicoUi(servico: ServicoApi): Service {
  return {
    id: servico.id,
    name: servico.nome,
    description: servico.descricao,
    price: servico.precoCentavos / 100,
    duration: servico.duracaoMinutos,
    // Só imagem da galeria: registro antigo fora dela volta para a
    // primeira da galeria, em vez de quebrar ao salvar a edição.
    image: (SERVICE_IMAGES as readonly string[]).includes(servico.imagemUrl ?? '')
      ? (servico.imagemUrl as string)
      : SERVICE_IMAGES[0],
    active: servico.ativo,
  }
}

function paraDadosApi(servico: Omit<Service, 'id'>): DadosServico {
  return {
    nome: servico.name,
    descricao: servico.description?.trim() || undefined,
    precoCentavos: Math.round(servico.price * 100),
    duracaoMinutos: servico.duration,
    imagemUrl: servico.image,
    ativo: servico.active,
  }
}

/** Serviços reais da API (GET/POST/PATCH/DELETE /api/admin/servicos). */
export function useServices() {
  const [services, setServices] = useState<Service[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadServices = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      setServices((await listarServicos()).map(paraServicoUi))
    } catch (erro) {
      setError(mensagemDeErro(erro, 'Não foi possível carregar os serviços.'))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadServices()
  }, [loadServices])

  const createService = async (serviceData: Omit<Service, 'id'>): Promise<Service> => {
    const criado = paraServicoUi(await criarServico(paraDadosApi(serviceData)))
    setServices((prev) => [...prev, criado])
    return criado
  }

  const updateService = async (
    id: string,
    serviceData: Omit<Service, 'id'>,
  ): Promise<Service> => {
    const atualizado = paraServicoUi(await atualizarServico(id, paraDadosApi(serviceData)))
    setServices((prev) => prev.map((s) => (s.id === id ? atualizado : s)))
    return atualizado
  }

  /** Excluir na tela desativa o serviço na API (ele some da agenda pública). */
  const deleteService = async (id: string): Promise<void> => {
    const desativado = paraServicoUi(await desativarServico(id))
    setServices((prev) => prev.map((s) => (s.id === id ? desativado : s)))
  }

  const getServiceById = (id: string): Service | undefined => {
    return services.find((s) => s.id === id)
  }

  return {
    services,
    isLoading,
    error,
    createService,
    updateService,
    deleteService,
    getServiceById,
    refresh: loadServices,
  }
}
