import { Cpu } from "lucide-react";
import { AdminLlmSettings } from "@/components/app/admin-llm-settings";
import { availableModels, llmSettingsView } from "@/lib/llm/platform-settings";
import { AdminPanel } from "./ui";

export async function ModelsTab() {
  const [settings, models] = await Promise.all([llmSettingsView(), availableModels()]);
  return (
    <AdminPanel
      title="AI models"
      description="Which model answers visitors, the backup behind it, and their API keys. Applies to every chatbot set to the platform default; a chatbot can also be given its own model in its Behavior tab."
      icon={Cpu}
    >
      <AdminLlmSettings models={models} settings={settings} />
    </AdminPanel>
  );
}
