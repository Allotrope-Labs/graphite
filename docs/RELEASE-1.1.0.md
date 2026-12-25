# Graphite 1.1.0 — Intent Hold

If you’ve ever had to wiggle the pen tip to open the Pie menu, try holding it still instead. On some tablets, the browser stops reporting pressure as soon as the pen stops moving. **Intent Hold** can recognize the hold even when the last reading was zero, as long as the tip is still touching the tablet.

## Try it

1. In Graphite’s **Hardware** settings, select **Pointer Events** (the default) or **Automatic**.
2. Touch the canvas and hold the pen still. Wait for the ring to fill, then slide toward a tool and lift the pen.
3. If the menu opens while you’re dotting letters, lower **Compensation packets** in the Pie menu settings. Set it to **0** to turn off Intent Hold.

By default, only the first four pressure readings qualify, counting initial contact. From the fifth reading until you lift the pen, the usual pressure threshold applies. Intent Hold changes only how the menu opens. Your strokes keep their actual pressure. **Windows Native** remains available and uses its own pressure handling.

**Upgrading?** Graphite keeps your saved settings. To try the factory profile, use a pressure threshold of **0.38**, an Intent Hold minimum of **0.00**, **4** compensation packets, a **180 ms** hold delay and **4.6 px** of movement during the hold.

**Also fixed:** Noti’s icon now lifts straight up when you hover over its slot in either Pie menu layout.

**Install or update:** Use BRAT with `https://github.com/Allotrope-Labs/graphite` or close Obsidian and extract `graphite-1.1.0-plugin.zip` into `.obsidian/plugins/`. Keep `graphite/data.json`. [Upgrading from 1.0.0 or a beta? Migrate the old plugin ID first.](https://github.com/Allotrope-Labs/graphite/blob/1.1.0/docs/RELEASE-1.0.1.md#upgrading)

## По-русски

Если для вызова Pie-menu приходилось шевелить кончиком пера, теперь попробуйте просто удержать его на месте. На некоторых планшетах браузер перестаёт передавать показания давления, как только перо замирает. **Intent Hold** может распознать удержание даже при последнем показании 0,00, пока наконечник касается планшета.

### Как попробовать

1. В настройках Graphite откройте **«Оборудование»** и выберите **Pointer Events** (по умолчанию) или **«Автоматически»**.
2. Коснитесь холста и удерживайте перо на месте. Дождитесь заполнения кольца, проведите пером к нужному инструменту и поднимите его.
3. Если меню мешает ставить точки, уменьшите значение **«Пакеты компенсации»** в настройках Pie-menu. Значение **0** отключает Intent Hold.

По умолчанию компенсация действует только для первых четырёх показаний давления, включая касание. С пятого показания до отрыва пера действует обычный порог. Intent Hold влияет только на вызов меню. При письме сохраняется реальный нажим. В режиме **Windows Native** давление обрабатывается как прежде.

**При обновлении** Graphite сохраняет ваши настройки. Чтобы попробовать заводской профиль, выставьте порог давления **0,38**, минимум Intent Hold **0,00**, **4** пакета компенсации, выдержку **180 мс** и допустимое движение при удержании **4,6 px**.

**Ещё одно исправление:** при наведении иконка Noti теперь поднимается прямо вверх в обеих раскладках Pie-menu.

**Установка и обновление:** в BRAT укажите `https://github.com/Allotrope-Labs/graphite` или закройте Obsidian и распакуйте `graphite-1.1.0-plugin.zip` в `.obsidian/plugins/`. Сохраните `graphite/data.json`. [Для версии 1.0.0 и беты сначала перенесите установку на новый ID.](https://github.com/Allotrope-Labs/graphite/blob/1.1.0/docs/RELEASE-1.0.1.md#по-русски)
