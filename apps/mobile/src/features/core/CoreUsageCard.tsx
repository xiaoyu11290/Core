import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { usageSummaryInput } from "@t3tools/client-runtime/state/usage";
import { AuthDiagnosticsReadScope, USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { formatCount, formatDayShort, formatTokens, makeWindow } from "@t3tools/shared/usageFormat";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import { useAtomValue } from "@effect/atom-react";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { Glyph, IconButton, Touch, ui, useCoreTheme } from "./CoreUI";
import { usageSeries, type CoreProjectRef } from "./coreWorkspaceModel";

export function CoreUsageCard({
  project,
  active,
  startWithProject = false,
}: {
  project: CoreProjectRef;
  active: boolean;
  startWithProject?: boolean;
}) {
  const c = useCoreTheme();
  const [days, setDays] = useState<7 | 30>(30);
  const [local, setLocal] = useState(startWithProject);
  const { environmentId } = project;
  const projectId = local ? project.id : undefined;
  const canRead = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const now = useNowMinuteMs();
  const range = useMemo(() => makeWindow(30, new Date(now)), [now]);
  const filter = useAtomValue(serverEnvironment.usageModelFilterAtom(environmentId));
  const query = useEnvironmentQuery(
    active && canRead
      ? serverEnvironment.usageSummary({
          environmentId,
          input: usageSummaryInput(
            {
              ...range,
              pricingMode: "cached",
              ...(projectId ? { projectId } : { attributedProjectsOnly: true }),
            },
            filter,
          ),
        })
      : null,
  );
  const summary = query.data;
  const merged = useMemo(
    () =>
      summary ? mergeUsage([{ environmentId, label: "", summary }], USAGE_CONTRACT_VERSION) : null,
    [environmentId, summary],
  );
  const series =
    summary && merged && !merged.contractMismatches.length
      ? usageSeries(summary, range, projectId, merged.daily, days)
      : null;
  const pending = query.isPending || summary?.sources.some((s) => s.refreshing);
  if (!active || !canRead) {
    return (
      <Text style={[ui.meta, { color: c.muted, textAlign: "center" }]}>
        {!active ? "连接电脑后查看近期用量" : "此连接没有查看用量的权限"}
      </Text>
    );
  }
  const toggle = local ? "查看全部项目" : "当前项目用量";
  return (
    <View
      style={[
        ui.box,
        {
          backgroundColor: c.background,
          borderColor: c.line,
          paddingHorizontal: 16,
          paddingTop: 11,
          paddingBottom: 3,
          gap: 8,
        },
      ]}
    >
      <View style={[ui.row, { gap: 4 }]}>
        <View style={ui.grow}>
          <Text style={[ui.name, { color: c.text }]}>近期用量</Text>
          <Text style={[ui.meta, { color: c.muted }]}>
            {local ? "当前项目" : "这台电脑的所有项目"}
          </Text>
        </View>
        <View style={[ui.row, { gap: 2 }]}>
          {([7, 30] as const).map((n) => (
            <Touch
              key={n}
              label={"近 " + n + " 天"}
              selected={days === n}
              onPress={() => setDays(n)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text
                style={[
                  ui.caption,
                  {
                    paddingVertical: 7,
                    paddingHorizontal: 10,
                    borderRadius: 10,
                    overflow: "hidden",
                    color: days === n ? c.action : c.muted,
                    backgroundColor: days === n ? c.pale : "transparent",
                  },
                ]}
              >
                近 {n} 天
              </Text>
            </Touch>
          ))}
        </View>
      </View>
      {series && (!pending || series.total > 0) ? (
        <>
          <View style={[ui.row, { gap: 18 }]}>
            <View
              style={{ flexShrink: 1 }}
              accessible
              accessibilityLabel={formatCount(series.total) + " tokens"}
            >
              <Text style={[ui.title, { color: c.text, fontVariant: ["tabular-nums"] }]}>
                {formatTokens(series.total)}
              </Text>
              <Text style={[ui.meta, { color: c.muted }]}>tokens</Text>
            </View>
            <View style={[ui.grow, { gap: 4, maxWidth: 208, marginLeft: "auto" }]}>
              <View
                style={{
                  height: 36,
                  flexDirection: "row",
                  alignItems: "flex-end",
                  gap: days === 7 ? 6 : 2,
                }}
                accessible={false}
              >
                {series.values.map((value, i) => (
                  <View
                    key={series.dates[i]}
                    style={{
                      flex: 1,
                      borderRadius: 3,
                      height: value && series.peak ? Math.max(3, (36 * value) / series.peak) : 2,
                      backgroundColor: value ? c.action : c.line,
                    }}
                  />
                ))}
              </View>
              <View style={[ui.row, { justifyContent: "space-between" }]}>
                <Text style={[ui.meta, { color: c.muted }]}>
                  {formatDayShort(series.first, "zh-CN")}
                </Text>
                <Text style={[ui.meta, { color: c.muted }]}>
                  {formatDayShort(range.untilDay, "zh-CN")}
                </Text>
              </View>
            </View>
          </View>
          {query.error || pending ? (
            <Text style={[ui.meta, { color: c.muted }]}>
              {query.error ? "刷新失败，显示上次统计" : "正在更新统计…"}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={[ui.body, { color: c.muted, paddingVertical: 8 }]}>
          {pending ? "正在读取用量…" : "暂时无法读取这个范围的用量"}
        </Text>
      )}
      <View style={[ui.row, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line }]}>
        <Touch
          label={toggle}
          onPress={() => setLocal(!local)}
          style={{ ...ui.row, gap: 4, minHeight: 44, flex: 1 }}
        >
          <Text style={[ui.meta, { color: c.action, fontWeight: "600" }]}>{toggle}</Text>
          <Glyph name="arrow.left.arrow.right" size={13} color={c.action} />
        </Touch>
        <IconButton
          name="arrow.clockwise"
          tint={c.muted}
          label="刷新用量"
          disabled={query.isPending}
          onPress={query.refresh}
        />
      </View>
    </View>
  );
}
