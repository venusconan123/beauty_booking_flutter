import 'package:flutter/material.dart';

import '../models/monthly_roster.dart';
import '../services/scheduling_service.dart';

/// Controls scroll separately in short windows, preserving the frozen grid.
class RosterViewport extends StatelessWidget {
  const RosterViewport({super.key, required this.controls, required this.grid});
  final List<Widget> controls;
  final Widget grid;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(maxHeight: constraints.maxHeight * .55),
          child: SingleChildScrollView(
            key: const ValueKey('roster-controls-scroll'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: controls,
            ),
          ),
        ),
        Expanded(child: grid),
      ],
    ),
  );
}

/// A shift selector that separates the selected label from its time range
/// so the dropdown arrow and text fit even inside a narrow mobile dialog.
class RosterShiftPicker extends StatelessWidget {
  const RosterShiftPicker({
    super.key,
    required this.code,
    required this.onChanged,
  });

  final String code;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final shift = rosterShifts.firstWhere((s) => s.code == code);
    return DropdownButtonFormField<String>(
      initialValue: code,
      isExpanded: true,
      itemHeight: null,
      decoration: InputDecoration(
        labelText: 'Ca làm / nghỉ',
        helperText: shift.start == null
            ? shift.label
            : '${rosterClock(shift.start!)}–${rosterClock(shift.end!)}',
        helperMaxLines: 2,
      ),
      selectedItemBuilder: (context) => [
        for (final item in rosterShifts)
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              '${item.code} • ${item.label}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
      items: [
        for (final item in rosterShifts)
          DropdownMenuItem<String>(
            value: item.code,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                '${item.code} • ${item.label}${item.start == null ? '' : ' ${rosterClock(item.start!)}–${rosterClock(item.end!)}'}',
                softWrap: true,
              ),
            ),
          ),
      ],
      onChanged: (value) {
        if (value != null) onChanged(value);
      },
    );
  }
}

/// Two synchronized vertical panes keep names frozen; only the day pane scrolls
/// horizontally. Header rows are outside both vertical lists.
class MonthlyRosterGrid extends StatefulWidget {
  const MonthlyRosterGrid({
    super.key,
    required this.month,
    required this.employees,
    required this.entries,
    required this.selected,
    required this.readOnly,
    required this.selecting,
    required this.onSelect,
    required this.onDetails,
    required this.today,
    this.enabled = true,
  });
  final DateTime month;
  final List<RosterEmployee> employees;
  final List<RosterEntry> entries;
  final Set<String> selected;
  final bool readOnly, selecting, enabled;
  final String today;
  final void Function(String) onSelect;
  final void Function(RosterEmployee, String, List<RosterEntry>) onDetails;
  @override
  State<MonthlyRosterGrid> createState() => _MonthlyRosterGridState();
}

class _MonthlyRosterGridState extends State<MonthlyRosterGrid> {
  final _names = ScrollController(),
      _days = ScrollController(),
      _horizontal = ScrollController();
  bool _syncing = false;
  @override
  void initState() {
    super.initState();
    _names.addListener(() => _sync(_names, _days));
    _days.addListener(() => _sync(_days, _names));
  }

  void _sync(ScrollController from, ScrollController to) {
    if (_syncing || !to.hasClients) return;
    _syncing = true;
    to.jumpTo(
      from.offset.clamp(
        to.position.minScrollExtent,
        to.position.maxScrollExtent,
      ),
    );
    _syncing = false;
  }

  @override
  void dispose() {
    _names.dispose();
    _days.dispose();
    _horizontal.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dates = rosterDays(widget.month);
    final indexed = <String, List<RosterEntry>>{};
    for (final entry in widget.entries.where((e) => e.active)) {
      indexed
          .putIfAbsent(rosterCellKey(entry.employeeId, entry.dateKey), () => [])
          .add(entry);
    }
    if (widget.employees.isEmpty) {
      return const Center(child: Text('Chưa có nhân viên tại chi nhánh này.'));
    }
    return LayoutBuilder(
      builder: (context, size) {
        final nameWidth = size.maxWidth < 500 ? 132.0 : 190.0;
        final textScale = MediaQuery.textScalerOf(context);
        final scale = (textScale.scale(14) / 14).clamp(1.0, 3.0).toDouble();
        final dayWidth = 68.0 * scale;
        final rowHeight = 76.0 * scale;
        final headerHeight = (50.0 * scale)
            .clamp(0.0, size.maxHeight)
            .toDouble();
        const ink = Color(0xff0b1623);
        const gold = Color(0xffd9ad60);
        const line = Color(0xffe2e6eb);
        Widget header(
          String label, {
          bool weekend = false,
          bool today = false,
        }) => Container(
          alignment: Alignment.center,
          height: headerHeight,
          decoration: BoxDecoration(
            color: today
                ? gold
                : weekend
                ? const Color(0xff253447)
                : ink,
            border: Border.all(color: Colors.white24, width: .5),
          ),
          child: Text(
            label,
            textAlign: TextAlign.center,
            style: TextStyle(
              color: today ? ink : Colors.white,
              fontWeight: FontWeight.w700,
            ),
          ),
        );
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: nameWidth,
              child: Column(
                children: [
                  header('Nhân viên'),
                  Expanded(
                    child: ListView.builder(
                      key: const ValueKey('roster-names'),
                      controller: _names,
                      itemExtent: rowHeight,
                      itemCount: widget.employees.length,
                      itemBuilder: (context, i) {
                        final person = widget.employees[i];
                        return Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                          alignment: Alignment.centerLeft,
                          decoration: BoxDecoration(
                            color: i.isEven
                                ? Colors.white
                                : const Color(0xfff5f7fb),
                            border: Border.all(color: line, width: .5),
                          ),
                          child: Tooltip(
                            message: person.name,
                            child: Text(
                              '${person.name}${person.active ? '' : ' (ngừng hoạt động)'}',
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: Scrollbar(
                controller: _horizontal,
                thumbVisibility: true,
                notificationPredicate: (n) => n.metrics.axis == Axis.horizontal,
                child: SingleChildScrollView(
                  key: const ValueKey('roster-horizontal'),
                  controller: _horizontal,
                  scrollDirection: Axis.horizontal,
                  child: SizedBox(
                    width: dates.length * dayWidth,
                    height: size.maxHeight,
                    child: Column(
                      children: [
                        Row(
                          children: [
                            for (final day in dates)
                              SizedBox(
                                width: dayWidth,
                                child: header(
                                  '${day.day.toString().padLeft(2, '0')}\n${rosterDayName(day.weekday)}',
                                  weekend: day.weekday >= 6,
                                  today:
                                      SchedulingService.dateKey(day) ==
                                      widget.today,
                                ),
                              ),
                          ],
                        ),
                        Expanded(
                          child: ListView.builder(
                            key: const ValueKey('roster-days'),
                            controller: _days,
                            itemExtent: rowHeight,
                            itemCount: widget.employees.length,
                            itemBuilder: (context, i) {
                              final person = widget.employees[i];
                              return Row(
                                children: [
                                  for (final day in dates)
                                    Builder(
                                      builder: (context) {
                                        final date = SchedulingService.dateKey(
                                              day,
                                            ),
                                            key = rosterCellKey(
                                              person.id,
                                              SchedulingService.dateKey(day),
                                            );
                                        final rows = indexed[key] ?? [];
                                        final selected = widget.selected
                                            .contains(key);
                                        final editable =
                                            !widget.readOnly &&
                                            widget.enabled &&
                                            person.active &&
                                            date.compareTo(widget.today) >= 0;
                                        return Semantics(
                                          label:
                                              '${person.name}, $date, ${rows.isEmpty ? 'Chưa xếp' : rows.map((e) => '${e.code} ${e.hours}').join(', ')}',
                                          selected: selected,
                                          button: true,
                                          child: SizedBox(
                                            width: dayWidth,
                                            height: rowHeight,
                                            child: Material(
                                              color: selected
                                                  ? const Color(0xfffbf0dc)
                                                  : (day.weekday >= 6
                                                        ? const Color(
                                                            0xfffff8f4,
                                                          )
                                                        : (i.isEven
                                                              ? Colors.white
                                                              : const Color(
                                                                  0xfff5f7fb,
                                                                ))),
                                              child: InkWell(
                                                key: ValueKey('cell-$key'),
                                                onTap: !widget.enabled
                                                    ? null
                                                    : () {
                                                        if (editable &&
                                                            (widget.selecting ||
                                                                rows.isEmpty)) {
                                                          widget.onSelect(key);
                                                        } else {
                                                          widget.onDetails(
                                                            person,
                                                            date,
                                                            rows,
                                                          );
                                                        }
                                                      },
                                                onLongPress: editable
                                                    ? () => widget.onSelect(key)
                                                    : null,
                                                child: Container(
                                                  padding: const EdgeInsets.all(
                                                    3,
                                                  ),
                                                  decoration: BoxDecoration(
                                                    border: Border.all(
                                                      color: selected
                                                          ? const Color(
                                                              0xffa56d24,
                                                            )
                                                          : line,
                                                      width: selected ? 2 : .5,
                                                    ),
                                                  ),
                                                  child: rows.isEmpty
                                                      ? Center(
                                                          child: selected
                                                              ? const Icon(
                                                                  Icons.check,
                                                                  size: 18,
                                                                )
                                                              : null,
                                                        )
                                                      : Column(
                                                          mainAxisAlignment:
                                                              MainAxisAlignment
                                                                  .center,
                                                          children: [
                                                            for (final row
                                                                in rows.take(2))
                                                              Tooltip(
                                                                message:
                                                                    '${row.code} • ${row.hours}',
                                                                child: Container(
                                                                  margin:
                                                                      const EdgeInsets.symmetric(
                                                                        vertical:
                                                                            1,
                                                                      ),
                                                                  padding:
                                                                      const EdgeInsets.symmetric(
                                                                        horizontal:
                                                                            4,
                                                                        vertical:
                                                                            2,
                                                                      ),
                                                                  decoration: BoxDecoration(
                                                                    color: rosterShifts
                                                                        .firstWhere(
                                                                          (s) =>
                                                                              s.code ==
                                                                              row.code,
                                                                        )
                                                                        .color,
                                                                    borderRadius:
                                                                        BorderRadius.circular(
                                                                          4,
                                                                        ),
                                                                  ),
                                                                  child: Text(
                                                                    row.code,
                                                                    style: const TextStyle(
                                                                      color: Colors
                                                                          .white,
                                                                      fontSize:
                                                                          12,
                                                                      fontWeight:
                                                                          FontWeight
                                                                              .bold,
                                                                    ),
                                                                  ),
                                                                ),
                                                              ),
                                                            if (rows.length > 2)
                                                              Text(
                                                                '+${rows.length - 2}',
                                                                style:
                                                                    const TextStyle(
                                                                      fontSize:
                                                                          10,
                                                                    ),
                                                              ),
                                                          ],
                                                        ),
                                                ),
                                              ),
                                            ),
                                          ),
                                        );
                                      },
                                    ),
                                ],
                              );
                            },
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}
