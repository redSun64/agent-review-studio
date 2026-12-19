import { useEffect, useRef, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Choice, MUTED } from "@/lib/ui";
import { errorText, type ApiFn } from "@/lib/api";
import type { Draft, Provider } from "@/types";

interface TestResult {
  failed?: boolean;
  text: string;
}

/** Provider editor: discover available models, pick them, and test the connection. */
export function ModelPicker({
  draft,
  update,
  api,
}: {
  draft: Draft;
  update: (key: string, value: unknown) => void;
  api: ApiFn;
}) {
  const d = draft.data as Provider;
  const [found, setFound] = useState<string[]>([]);
  const [hint, setHint] = useState("");
  const [manual, setManual] = useState("");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [choice, setChoice] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const discoverSerial = useRef(0);
  const testSerial = useRef(0);

  const models = d.models ?? [];
  const model = models.includes(choice) ? choice : models[0] || "";

  useEffect(() => {
    testSerial.current++;
    setTesting(false);
    setResult(null);
  }, [d.url, d.api, d.apiKey, d.name, model]);

  async function testConnection() {
    const seq = ++testSerial.current;
    setTesting(true);
    setResult(null);
    try {
      const v = await api<{ models?: string[]; ms: number }>("test", {
        kind: 4,
        index: draft.index,
        name: d.name,
        url: d.url,
        api: d.api,
        apiKey: d.apiKey,
        model,
      });
      if (seq !== testSerial.current) return;
      if (v.models) {
        setFound(v.models);
        setHint("发现 " + v.models.length + " 个模型");
      }
      setResult({
        text:
          (model ? "模型调用成功 · " + model : "模型列表可访问，未调用模型") +
          " · " +
          v.ms +
          " ms",
      });
    } catch (e) {
      if (seq === testSerial.current) {
        setResult({ failed: true, text: errorText(e) });
      }
    } finally {
      if (seq === testSerial.current) setTesting(false);
    }
  }

  const options = [...new Set([...models, ...found])];
  const visible = options.filter((id) =>
    id.toLowerCase().includes(filter.toLowerCase()),
  );

  async function discover() {
    const seq = ++discoverSerial.current;
    setLoading(true);
    setHint("");
    try {
      const { models: discovered } = await api<{ models: string[] }>(
        "models/discover",
        {
          index: draft.index,
          name: d.name,
          api: d.api,
          url: d.url,
          apiKey: d.apiKey,
        },
      );
      if (discoverSerial.current !== seq) return;
      setFound(discovered);
      setHint("发现 " + discovered.length + " 个模型");
      if (!models.length && discovered.length === 1) {
        update("models", discovered);
      }
    } catch (e) {
      if (discoverSerial.current === seq) setHint(errorText(e));
    } finally {
      if (discoverSerial.current === seq) setLoading(false);
    }
  }

  // Auto-discover once a new provider or a typed key targets a valid URL.
  useEffect(() => {
    discoverSerial.current++;
    setLoading(false);
    setFound([]);
    setHint("");
    const target = (draft.index < 0 || Boolean(d.apiKey?.trim())) && /^https?:\/\/[^/]+/.test(d.url ?? "");
    if (!target) return;
    const timer = setTimeout(() => void discover(), 800);
    return () => {
      clearTimeout(timer);
      discoverSerial.current++;
    };
    // Intentionally keyed on the connection target only.
  }, [d.url, d.api, d.apiKey]);

  function addManual() {
    const value = manual.trim();
    if (!value) return;
    update("models", [...new Set([...models, value])]);
    setManual("");
    setFilter("");
  }

  return (
    <div className="grid gap-3">
      <div className="flex gap-2 items-center">
        <div className="min-w-0 flex-1">
          {models.length > 1 ? (
            <Choice
              label="测试模型"
              value={models.indexOf(model)}
              items={models}
              change={(v) => setChoice(models[Number(v)])}
            />
          ) : (
            <p className="text-xs break-all">
              {model ? "测试模型 · " + model : "未选模型时仅测试列表接口"}
            </p>
          )}
        </div>
        <Button
          disabled={!d.url || testing}
          variant="outline"
          onClick={testConnection}
        >
          {testing ? "测试中…" : "测试连接"}
        </Button>
      </div>
      {result && (
        <p
          role="status"
          className={
            result.failed ? "text-xs text-red-700" : "text-xs text-emerald-700"
          }
        >
          {result.text}
        </p>
      )}
      <div className="flex items-center justify-between">
        <Label>可用模型 · 已选 {models.length}</Label>
        <Button
          variant="outline"
          size="sm"
          onClick={discover}
          disabled={!d.url || loading}
        >
          {loading ? "正在发现…" : found.length ? "刷新模型" : "自动发现"}
        </Button>
      </div>
      <p className={MUTED} role="status">
        {hint ||
          (!d.url
            ? "填写 Base URL 后自动获取模型。"
            : "勾选要在审查策略中使用的模型。")}
      </p>
      {options.length > 0 && (
        <Card size="sm">
          <CardContent className="grid gap-2">
            {options.length > 6 && (
              <Input
                value={filter}
                placeholder="搜索模型"
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            <div className="max-h-52 overflow-y-auto">
              {visible.map((id) => (
                <Label key={id} className="py-2 break-all">
                  <Checkbox
                    checked={models.includes(id)}
                    onCheckedChange={(v) =>
                      update(
                        "models",
                        v ? [...models, id] : models.filter((x) => x !== id),
                      )
                    }
                  />
                  {id}
                  {found.length > 0 && !found.includes(id) && (
                    <Badge variant="outline">未返回</Badge>
                  )}
                </Label>
              ))}
            </div>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  update("models", [...new Set([...models, ...visible])])
                }
              >
                全选当前
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFound(options);
                  update("models", []);
                }}
              >
                清空选择
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="flex items-center gap-2">
        <Input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="手动补充模型 ID"
          onKeyDown={(e) => {
            if (e.key === "Enter") addManual();
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!manual.trim()}
          onClick={addManual}
        >
          添加
        </Button>
      </div>
    </div>
  );
}
