import 'dart:async';

import 'package:flutter/material.dart';
import 'package:social_monitor_design_system/social_monitor_design_system.dart';

import '../../application/contracts/ai_providers_catalog.dart';
import 'summary_preference_form_controls.dart';

/// In-app panel for configuring the self-hosted AI scoring provider live.
class AiProvidersPanel extends StatefulWidget {
  const AiProvidersPanel({super.key, required this.client});

  final AiProvidersCatalog client;

  @override
  State<AiProvidersPanel> createState() => _AiProvidersPanelState();
}

class _AiProvidersPanelState extends State<AiProvidersPanel> {
  static const _providers = <String, String>{
    'openrouter-chat': 'OpenRouter Chat (free)',
    'openrouter-systemone': 'SystemOne (Jev)',
    'openai-decisions': 'OpenAI Decisions',
  };

  final _keyController = TextEditingController();
  final _modelController = TextEditingController(
    text: AiProvidersStatus.defaultChatModel,
  );
  final _baseUrlController = TextEditingController(
    text: AiProvidersStatus.defaultChatBaseUrl,
  );
  bool _loading = true;
  bool _saving = false;
  bool _testing = false;
  bool _enabled = false;
  bool _configured = false;
  String _provider = 'openrouter-chat';
  String? _message;
  bool _isError = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _keyController.dispose();
    _modelController.dispose();
    _baseUrlController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final status = await widget.client.loadStatus();
      if (!mounted) return;
      setState(() {
        _loading = false;
        _enabled = status.enabled;
        _configured = status.configured;
        if (_providers.containsKey(status.provider)) {
          _provider = status.provider;
        }
        _modelController.text = status.model;
        _baseUrlController.text = status.baseUrl;
        _message = status.message;
        _isError = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _enabled = false;
        _message = 'Could not reach AI provider settings endpoint.';
        _isError = true;
      });
    }
  }

  Future<void> _save() async {
    final apiKey = _keyController.text.trim();
    if (!_configured && (apiKey.length < 8 || apiKey.contains(RegExp(r'\s')))) {
      setState(() {
        _message = 'API key must be 8-512 characters without whitespace.';
        _isError = true;
      });
      return;
    }
    setState(() {
      _saving = true;
      _message = null;
      _isError = false;
    });
    try {
      final status = await widget.client.saveKey(
        provider: _provider,
        model: _modelController.text.trim(),
        baseUrl: _baseUrlController.text.trim(),
        apiKey: apiKey.isEmpty ? null : apiKey,
      );
      if (!mounted) return;
      _keyController.clear();
      setState(() {
        _saving = false;
        _configured = status.configured;
        _modelController.text = status.model;
        _baseUrlController.text = status.baseUrl;
        _message =
            status.message ?? 'Saved. Applied live without restarting.';
        _isError = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _message = 'Failed to save provider settings. Check values and logs.';
        _isError = true;
      });
    }
  }

  Future<void> _test() async {
    final apiKey = _keyController.text.trim();
    setState(() {
      _testing = true;
      _message = null;
      _isError = false;
    });
    try {
      final result = await widget.client.testProvider(
        provider: _provider,
        model: _modelController.text.trim(),
        baseUrl: _baseUrlController.text.trim(),
        apiKey: apiKey.isEmpty ? null : apiKey,
      );
      if (!mounted) return;
      setState(() {
        _testing = false;
        _message = result.message;
        _isError = !result.ok;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _testing = false;
        _message = 'Test request failed. Check network and backend logs.';
        _isError = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final statusLabel = _loading
        ? 'Loading'
        : _saving
        ? 'Saving'
        : _configured
        ? 'Configured'
        : 'Not set';
    final isChat = _provider == 'openrouter-chat';

    return SummaryPreferencePanelShell(
      title: 'AI providers',
      statusLabel: statusLabel,
      child: _loading
          ? const Center(child: CircularProgressIndicator())
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Configure your scoring provider, model and API key live (no restart needed). Keys are stored only on disk in .social-monitor/scoring.env.',
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                SegmentedButton<String>(
                  key: const ValueKey('settings-ai-provider-selector'),
                  segments: _providers.entries
                      .map(
                        (e) => ButtonSegment<String>(
                          value: e.key,
                          label: Text(e.value),
                        ),
                      )
                      .toList(),
                  selected: {_provider},
                  onSelectionChanged: _enabled && !_saving
                      ? (selection) {
                          setState(() => _provider = selection.first);
                        }
                      : null,
                ),
                if (isChat) ...[
                  const SizedBox(height: AppSpacing.md),
                  TextField(
                    key: const ValueKey('settings-ai-provider-model-field'),
                    controller: _modelController,
                    enabled: _enabled && !_saving,
                    autocorrect: false,
                    decoration: const InputDecoration(
                      labelText: 'Model',
                      hintText: AiProvidersStatus.defaultChatModel,
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  TextField(
                    key: const ValueKey('settings-ai-provider-base-url-field'),
                    controller: _baseUrlController,
                    enabled: _enabled && !_saving,
                    autocorrect: false,
                    decoration: const InputDecoration(
                      labelText: 'Base URL (OpenAI-compatible)',
                      hintText: AiProvidersStatus.defaultChatBaseUrl,
                      border: OutlineInputBorder(),
                    ),
                  ),
                ],
                const SizedBox(height: AppSpacing.md),
                TextField(
                  key: const ValueKey('settings-ai-provider-key-field'),
                  controller: _keyController,
                  enabled: _enabled && !_saving,
                  obscureText: true,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: InputDecoration(
                    labelText: 'API key',
                    hintText: _configured
                        ? 'Leave blank to keep the saved key'
                        : 'Paste your provider API key',
                    border: const OutlineInputBorder(),
                  ),
                ),
                if (_message != null) ...[
                  const SizedBox(height: AppSpacing.sm),
                  AppInlineProblem(
                    title: _isError ? 'AI provider error' : 'AI provider status',
                    message: _message!,
                    tone: _isError
                        ? AppProblemTone.warning
                        : AppProblemTone.neutral,
                  ),
                ],
                const SizedBox(height: AppSpacing.md),
                Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  children: [
                    FilledButton.icon(
                      key: const ValueKey('settings-ai-provider-save-button'),
                      onPressed: _enabled && !_saving && !_testing
                          ? () => unawaited(_save())
                          : null,
                      icon: const Icon(Icons.key_outlined),
                      label: Text(_saving ? 'Saving...' : 'Save provider'),
                    ),
                    OutlinedButton.icon(
                      key: const ValueKey('settings-ai-provider-test-button'),
                      onPressed: _enabled && !_saving && !_testing
                          ? () => unawaited(_test())
                          : null,
                      icon: const Icon(Icons.play_arrow_outlined),
                      label: Text(_testing ? 'Testing...' : 'Test provider'),
                    ),
                  ],
                ),
              ],
            ),
    );
  }
}
