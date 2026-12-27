class AiProvidersStatus {
  const AiProvidersStatus({
    required this.enabled,
    required this.provider,
    required this.model,
    required this.baseUrl,
    required this.configured,
    this.message,
  });

  static const defaultChatModel = 'nvidia/nemotron-3.5-super-vl:free';
  static const defaultChatBaseUrl =
      'https://openrouter.ai/api/v1/chat/completions';

  final bool enabled;
  final String provider;
  final String model;
  final String baseUrl;
  final bool configured;
  final String? message;

  static AiProvidersStatus fromMap(Map<String, Object?> data) {
    final provider = data['provider'];
    final model = data['model'];
    final baseUrl = data['baseUrl'];
    return AiProvidersStatus(
      enabled: data['enabled'] == true,
      provider: provider is String ? provider : 'openrouter-chat',
      model: model is String && model.isNotEmpty ? model : defaultChatModel,
      baseUrl: baseUrl is String && baseUrl.isNotEmpty
          ? baseUrl
          : defaultChatBaseUrl,
      configured: data['configured'] == true,
      message: data['message'] is String ? data['message'] as String : null,
    );
  }
}

class AiProviderTestResult {
  const AiProviderTestResult({
    required this.ok,
    required this.latencyMs,
    required this.message,
  });

  final bool ok;
  final int latencyMs;
  final String message;

  static AiProviderTestResult fromMap(Map<String, Object?> data) {
    final latency = data['latencyMs'];
    final message = data['message'];
    return AiProviderTestResult(
      ok: data['ok'] == true,
      latencyMs: latency is num ? latency.toInt() : 0,
      message: message is String ? message : 'Unknown result.',
    );
  }
}

abstract interface class AiProvidersCatalog {
  Future<AiProvidersStatus> loadStatus();
  Future<AiProvidersStatus> saveKey({
    required String provider,
    required String model,
    required String baseUrl,
    String? apiKey,
  });
  Future<AiProviderTestResult> testProvider({
    required String provider,
    required String model,
    required String baseUrl,
    String? apiKey,
  });
}
