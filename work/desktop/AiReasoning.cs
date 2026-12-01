/**
 * [INPUT]: 依赖 AiModelServices.cs 的 AiHubSettings / AiProviderEntry / AiScenarioBinding 与思考档位字段。
 * [OUTPUT]: 提供思考强度档位归一化、按模型定位服务商、场景绑定解析与请求体推理参数装配。
 * [POS]: WorkspaceWindow 大模型「思考强度」适配分部类，把 fast/balanced/deep 三档翻译为各服务商差异化的 reasoning 表达。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;

internal sealed partial class WorkspaceWindow
{
    private const string TierFast = "fast";
    private const string TierBalanced = "balanced";
    private const string TierDeep = "deep";

    private static bool IsValidReasoningTier(string tier)
    {
        return tier == TierFast || tier == TierBalanced || tier == TierDeep;
    }

    private static string NormalizeReasoningTier(string tier)
    {
        return IsValidReasoningTier(tier) ? tier : "";
    }

    private static string NormalizeThinkingMode(string mode, string baseUrl)
    {
        if (mode == "model" || mode == "effort" || mode == "think" || mode == "none") return mode;
        var lower = (baseUrl ?? "").ToLowerInvariant();
        if (lower.Contains("deepseek.com")) return "model";
        if (lower.Contains("siliconflow")) return "model";
        if (lower.Contains("moonshot.cn")) return "model";
        if (lower.Contains("bigmodel.cn")) return "model";
        if (lower.Contains("openai.com")) return "effort";
        if (lower.Contains("aliyuncs.com") || lower.Contains("dashscope")) return "think";
        return "none";
    }

    private static AiProviderEntry FindProviderByModelId(List<AiProviderEntry> providers, string modelId)
    {
        if (providers == null || string.IsNullOrEmpty(modelId)) return null;
        foreach (var p in providers)
        {
            if (string.Equals(p.defaultModel, modelId, StringComparison.Ordinal)) return p;
            if (string.Equals(p.deepModel, modelId, StringComparison.Ordinal)) return p;
        }
        return null;
    }

    private static AiScenarioBinding ResolveScenarioBinding(AiHubSettings hub, string scene)
    {
        if (scene == "subtitle") return hub.subtitle;
        if (scene == "vision")
        {
            var hasDedicatedVision = !string.IsNullOrEmpty(hub.vision.providerId) || !string.IsNullOrEmpty(hub.vision.model);
            return hasDedicatedVision ? hub.vision : hub.reader;
        }
        return hub.reader;
    }

    private static string ResolveEffectiveTier(AiHubSettings hub, AiScenarioBinding binding, string requestedTier)
    {
        if (IsValidReasoningTier(requestedTier)) return requestedTier;
        if (binding != null && IsValidReasoningTier(binding.reasoningTier)) return binding.reasoningTier;
        if (hub != null && IsValidReasoningTier(hub.defaultReasoningTier)) return hub.defaultReasoningTier;
        return TierBalanced;
    }

    // 把思考档位翻译为最终模型名与 OpenAI Chat Completions 顶层推理参数，写入请求体。
    private static void ApplyReasoningToBody(AiProviderEntry prov, string chosenModel, string tier, Dictionary<string, object> body)
    {
        var mode = string.IsNullOrEmpty(prov.thinkingMode) ? "none" : prov.thinkingMode;
        var deep = tier == TierDeep;
        if (mode == "model" && deep && !string.IsNullOrEmpty(prov.deepModel))
        {
            body["model"] = prov.deepModel;
        }
        else
        {
            body["model"] = chosenModel;
        }
        if (mode == "effort")
        {
            if (deep) body["reasoning_effort"] = "high";
            else if (tier == TierBalanced) body["reasoning_effort"] = "medium";
        }
        else if (mode == "think" && deep)
        {
            body["enable_thinking"] = true;
        }
    }
}
