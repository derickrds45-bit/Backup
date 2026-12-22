import { GoogleGenAI, ThinkingLevel } from '@google/genai';

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Chave GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateDiaryDraft(contextPayload: {
  worksiteName: string;
  date: string;
  weatherMorning: string;
  weatherAfternoon: string;
  workCondition: string;
  attendanceSummary: {
    present: number;
    absent: number;
    halfDay: number;
    totalHours: number;
    overtimeHours: number;
    rolesBreakdown: string;
  };
  productionItems: Array<{
    activityName: string;
    quantity: number;
    unit: string;
    location: string;
    teamName: string;
  }>;
  occurrencesList: Array<{
    title: string;
    category: string;
    severity: string;
    impactHours: number;
    description: string;
  }>;
  stockMovementsList: Array<{
    materialName: string;
    type: string;
    quantity: number;
    unit: string;
  }>;
}) {
  const ai = getAiClient();

  const prompt = `Você é um engenheiro civil sênior e especialista em Diário de Obra (RDO) no Brasil.
Com base EXCLUSIVAMENTE nos dados operacionais reais registrados abaixo, redija um texto objetivo, técnico e pronto para registro oficial no Diário de Obra (RDO) da AVA Construções.
Nunca invente números, serviços ou eventos que não estejam nos dados fornecidos. Se não houver registros em alguma categoria, mencione brevemente que não houve lançamentos naquela categoria.

DADOS REAIS DO DIA:
${JSON.stringify(contextPayload, null, 2)}

Retorne um JSON válido com exatamente estas 3 chaves em português do Brasil:
{
  "summary": "Resumo executivo do dia em 1 parágrafo claro (máx. 80 palavras).",
  "executedServices": "Lista objetiva em linhas dos serviços e quantitativos executados no dia.",
  "observations": "Observações técnicas, clima, impactos de ocorrências e pontos de atenção para o dia seguinte."
}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText);
  return {
    summary: String(parsed.summary || ''),
    executedServices: String(parsed.executedServices || ''),
    observations: String(parsed.observations || ''),
  };
}

export async function generateWorksiteAnalysis(payload: {
  question?: string;
  scopeName: string;
  metrics: unknown;
}) {
  const ai = getAiClient();

  const prompt = payload.question
    ? `Você é o assistente técnico de engenharia e gestão de obras do AVA Control (AVA Construções).
Responda à pergunta do apontador/gestor de obras em português do Brasil, de forma direta, precisa e baseada EXCLUSIVAMENTE nos dados reais abaixo. Cite números verificáveis dos dados. Não invente dados ausentes.

PERGUNTA DO USUÁRIO:
${payload.question}

ESCOPO: ${payload.scopeName}
DADOS OPERACIONAIS REAIS:
${JSON.stringify(payload.metrics, null, 2)}`
    : `Você é o consultor de engenharia e planejamento de obras do AVA Control (AVA Construções).
Analise os dados reais abaixo de "${payload.scopeName}" e produza um diagnóstico executivo conciso em português do Brasil estruturado em 4 tópicos curtos:
1. Situação Geral e Efetivo
2. Avanço Físico e Produtividade
3. Alertas Críticos (Ocorrências, Estoque Mínimo e Equipamentos)
4. Recomendações Práticas para a Próxima Jornada

Use apenas os dados fornecidos. Se algum módulo estiver sem registros, indique claramente o que cadastrar para melhorar o acompanhamento.

DADOS OPERACIONAIS REAIS:
${JSON.stringify(payload.metrics, null, 2)}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return {
    analysis: (response.text ?? '').trim(),
  };
}
