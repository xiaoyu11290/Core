import type { ChatChart } from "@t3tools/shared/chatChart";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

export function MarkdownChart({
  chart,
  textStyle,
}: {
  chart: ChatChart;
  textStyle: NativeMarkdownTextStyle;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const maximum = Math.max(...chart.rows.map((row) => row.value)) || 1;
  return (
    <View
      style={{
        padding: 12,
        gap: 10,
        borderWidth: 1,
        borderColor: textStyle.dividerColor,
        borderRadius: 12,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: textStyle.strongColor, fontFamily: textStyle.boldFontFamily }}
      >
        {chart.title}
        {chart.unit ? ` · ${chart.unit}` : ""}
      </Text>
      {chart.rows.map((row, i) => {
        const content = (
          <>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: textStyle.color, flexShrink: 1 }}>{row.label}</Text>
              <Text style={{ color: textStyle.strongColor }}>{row.value.toLocaleString()}</Text>
            </View>
            <View
              style={{
                height: 6,
                marginTop: 4,
                borderRadius: 3,
                backgroundColor: textStyle.dividerColor,
              }}
            >
              <View
                style={{
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: textStyle.linkColor,
                  width: `${100 * (row.value / maximum)}%`,
                }}
              />
            </View>
          </>
        );
        return row.detail ? (
          <Pressable
            key={row.label}
            accessibilityRole="button"
            accessibilityState={{ expanded: selected === i }}
            onPress={() => setSelected(selected === i ? null : i)}
            style={{ paddingVertical: 4 }}
          >
            {content}
            {selected === i && (
              <Text style={{ color: textStyle.color, marginTop: 4 }}>{row.detail}</Text>
            )}
          </Pressable>
        ) : (
          <View key={row.label}>{content}</View>
        );
      })}
      {chart.note && <Text style={{ color: textStyle.mutedColor }}>{chart.note}</Text>}
    </View>
  );
}
