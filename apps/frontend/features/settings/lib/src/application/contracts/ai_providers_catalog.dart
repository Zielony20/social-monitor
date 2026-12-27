class AiProvidersStatus {
  const AiProvidersStatus({
    required this.enabled,
    required this.provider,
    required this.configured,
    this.message,
  });

  final bool enabled;
  final String provider;
  final bool configured;
  final String? message;

  static AiProvidersStatus fromMap(Map<String, Object?> data) {
    final provider = data['provider'];
    return AiProvidersStatus(
      enabled: data['enabled'] == true,
      provider: provider is String ? provider : 'openrouter-systemone',
      configured: data['configured'] == true,
      message: data['message'] is String ? data['message'] as String : null,
    );
  }
}

abstract interface class AiProvidersCatalog {
  Future<AiProvidersStatus> loadStatus();
  Future<AiProvidersStatus> saveKey({
    required String provider,
    required String apiKey,
  });
}
