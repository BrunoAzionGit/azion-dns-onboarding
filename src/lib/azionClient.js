// Camada de acesso à Azion.
// Cada função tem o nome da ferramenta equivalente do Azion MCP Server (azion_*), para que o
// transporte possa ser trocado (REST v4 via proxy hoje, MCP amanhã) sem mexer no wizard.
// Contratos conferidos na spec pública https://api.azion.com/v4/openapi/openapi.yaml (v4.0.0).

export class AzionApiError extends Error {
  constructor(message, { status, method, path, body } = {}) {
    super(message);
    this.name = 'AzionApiError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

function describeError(json, status) {
  if (!json) return `HTTP ${status}`;
  if (typeof json.detail === 'string') return json.detail;
  if (Array.isArray(json.errors)) {
    return json.errors.map((e) => e.detail || e.title || JSON.stringify(e)).join('; ');
  }
  return JSON.stringify(json).slice(0, 300);
}

// Transporte REST: o navegador fala com o proxy (Azion Function), que repassa para api.azion.com/v4.
export function createRestTransport({ token, baseUrl = '/api/v4', fetchImpl = (...a) => fetch(...a) }) {
  return async function request(method, path, body) {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Token ${token}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { detail: text.slice(0, 300) };
    }
    if (!res.ok) {
      throw new AzionApiError(describeError(json, res.status), { status: res.status, method, path, body: json });
    }
    // Respostas de criação/leitura vêm como { state, data }; listas como { count, results, ... }.
    return json && 'data' in json && !('results' in json) ? json.data : json;
  };
}

async function listAll(request, path, { pageSize = 100, maxPages = 20 } = {}) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await request('GET', `${path}${sep}page=${page}&page_size=${pageSize}`);
    out.push(...(res?.results || []));
    if (!res?.next || out.length >= (res.count ?? 0)) break;
  }
  return out;
}

export function createAzionClient(request) {
  return {
    // Leitura
    azion_validate_token: () => request('GET', '/workspace/dns/zones?page_size=1'),
    // Conta dona do token: { id, client_id, name, ... }. Não diz de qual pessoa é.
    azion_get_account: () => request('GET', '/iam/account'),
    azion_list_dns_zones: () => listAll(request, '/workspace/dns/zones'),
    azion_list_dns_records: (zoneId) => listAll(request, `/workspace/dns/zones/${zoneId}/records`),
    azion_list_certificates: () => listAll(request, '/workspace/tls/certificates'),
    azion_list_firewalls: () => listAll(request, '/workspace/firewalls'),
    azion_list_connectors: () => listAll(request, '/workspace/connectors'),
    azion_list_applications: () => listAll(request, '/workspace/applications'),
    azion_list_workloads: () => listAll(request, '/workspace/workloads'),
    azion_list_cache_settings: (appId) => listAll(request, `/workspace/applications/${appId}/cache_settings`),
    azion_list_request_rules: (appId) => listAll(request, `/workspace/applications/${appId}/request_rules`),
    azion_list_response_rules: (appId) => listAll(request, `/workspace/applications/${appId}/response_rules`),
    azion_list_workload_deployments: (workloadId) => listAll(request, `/workspace/workloads/${workloadId}/deployments`),
    azion_list_network_lists: () => listAll(request, '/workspace/network_lists'),
    azion_list_wafs: () => listAll(request, '/workspace/wafs'),
    azion_list_firewall_rules: (firewallId) => listAll(request, `/workspace/firewalls/${firewallId}/request_rules`),
    azion_list_sql_databases: () => listAll(request, '/workspace/sql/databases'),
    azion_get_sql_database: (databaseId) => request('GET', `/workspace/sql/databases/${databaseId}`),

    // Leitura usada pelo deploy do proxy (scripts/deploy-proxy.mjs)
    azion_get_application: (appId) => request('GET', `/workspace/applications/${appId}`),
    azion_list_functions: () => listAll(request, '/workspace/functions'),
    azion_list_function_instances: (appId) => listAll(request, `/workspace/applications/${appId}/functions`),

    // Escrita
    azion_create_function: (body) => request('POST', '/workspace/functions', body),
    azion_update_function: (functionId, body) => request('PATCH', `/workspace/functions/${functionId}`, body),
    azion_update_application: (appId, body) => request('PATCH', `/workspace/applications/${appId}`, body),
    azion_create_function_instance: (appId, body) => request('POST', `/workspace/applications/${appId}/functions`, body),
    azion_update_request_rule: (appId, ruleId, body) =>
      request('PATCH', `/workspace/applications/${appId}/request_rules/${ruleId}`, body),
    azion_delete_request_rule: (appId, ruleId) => request('DELETE', `/workspace/applications/${appId}/request_rules/${ruleId}`),
    azion_create_dns_zone: (body) => request('POST', '/workspace/dns/zones', body),
    azion_create_dns_record: (zoneId, body) => request('POST', `/workspace/dns/zones/${zoneId}/records`, body),
    azion_create_connector: (body) => request('POST', '/workspace/connectors', body),
    azion_create_application: (body) => request('POST', '/workspace/applications', body),
    azion_create_cache_setting: (appId, body) => request('POST', `/workspace/applications/${appId}/cache_settings`, body),
    azion_create_request_rule: (appId, body) => request('POST', `/workspace/applications/${appId}/request_rules`, body),
    azion_create_response_rule: (appId, body) => request('POST', `/workspace/applications/${appId}/response_rules`, body),
    azion_create_workload: (body) => request('POST', '/workspace/workloads', body),
    // Não consta na spec pública v4.0.0; caminho e payload seguem o comando
    // `azion create workload-deployment` da CLI (strategy default com application/firewall).
    azion_create_workload_deployment: (workloadId, body) =>
      request('POST', `/workspace/workloads/${workloadId}/deployments`, body),

    // Segurança (POC Deploy)
    azion_create_waf: (body) => request('POST', '/workspace/wafs', body),
    azion_create_firewall: (body) => request('POST', '/workspace/firewalls', body),
    azion_create_firewall_rule: (firewallId, body) => request('POST', `/workspace/firewalls/${firewallId}/request_rules`, body),

    // SQL Database (registro de POCs na conta do analista)
    azion_create_sql_database: (body) => request('POST', '/workspace/sql/databases', body),
    azion_execute_sql: (databaseId, statements) => request('POST', `/workspace/sql/databases/${databaseId}/query`, { statements }),

    // Remoção de uma POC, na ordem inversa da criação
    azion_delete_workload: (id) => request('DELETE', `/workspace/workloads/${id}`),
    azion_delete_firewall: (id) => request('DELETE', `/workspace/firewalls/${id}`),
    azion_delete_waf: (id) => request('DELETE', `/workspace/wafs/${id}`),
    azion_delete_application: (id) => request('DELETE', `/workspace/applications/${id}`),
    azion_delete_connector: (id) => request('DELETE', `/workspace/connectors/${id}`),
  };
}

// Ferramentas de escrita na ordem em que o executor as chama, com o caminho REST correspondente.
export const WRITE_TOOLS = {
  azion_create_dns_zone: { method: 'POST', path: '/workspace/dns/zones' },
  azion_create_connector: { method: 'POST', path: '/workspace/connectors' },
  azion_create_application: { method: 'POST', path: '/workspace/applications' },
  azion_create_cache_setting: { method: 'POST', path: '/workspace/applications/{application_id}/cache_settings' },
  azion_create_request_rule: { method: 'POST', path: '/workspace/applications/{application_id}/request_rules' },
  azion_create_response_rule: { method: 'POST', path: '/workspace/applications/{application_id}/response_rules' },
  azion_create_workload: { method: 'POST', path: '/workspace/workloads' },
  azion_create_workload_deployment: { method: 'POST', path: '/workspace/workloads/{workload_id}/deployments' },
  azion_create_dns_record: { method: 'POST', path: '/workspace/dns/zones/{zone_id}/records' },
  azion_create_waf: { method: 'POST', path: '/workspace/wafs' },
  azion_create_firewall: { method: 'POST', path: '/workspace/firewalls' },
  azion_create_firewall_rule: { method: 'POST', path: '/workspace/firewalls/{firewall_id}/request_rules' },
};
