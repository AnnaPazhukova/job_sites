import { useEffect, useMemo, useState } from "react";
import { Check, GripVertical, Layers, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { Card, GhostButton, PageHeader, Pill, PrimaryButton, Select, TextArea, TextInput } from "../components/ui";
import { AttachmentsField, LargeAttachmentList } from "../components/Attachments";
import { fmtDateRu, GRADES, lessonLabel, uid } from "../lib/utils";
import { STARTER_CONTENT } from "../lib/methodologyContent";
import type { Attachment, Lesson, MethodNote, MethodNoteAttachments, MethodNoteTabKey, MethodNoteTabs, Student, Task } from "../lib/types";
import type { Updater } from "../lib/storage";

const subjectsForGrade = (grade: string) => {
  if (grade === "4 класс") return ["Олимпиадная математика"];
  if (grade === "5 класс") return ["Математика"];
  if (grade === "6 класс") return ["Математика", "Математика повышенного уровня"];
  if (grade === "9 класс") return ["Алгебра", "Геометрия", "ОГЭ-Матем", "ОГЭ-Инфа"];
  return ["Алгебра", "Геометрия"];
};
const ALL_SUBJECTS = ["Олимпиадная математика", "Математика", "Математика повышенного уровня", "Алгебра", "Геометрия", "ОГЭ-Матем", "ОГЭ-Инфа"];
// Legacy label for what's now "ОГЭ-Матем" — notes saved under the old name
// before this rename still carry it verbatim in stored data (subject is
// snapshotted on the note, not looked up live), so anywhere a subject is
// read for display/filtering it needs mapping through this first.
const LEGACY_SUBJECT_ALIASES: Record<string, string> = { "Подготовка к ОГЭ": "ОГЭ-Матем" };
function displaySubject(subject: string): string {
  return LEGACY_SUBJECT_ALIASES[subject] || subject;
}
const NOTE_GRADES = GRADES.filter((g) => g !== "10 класс" && g !== "11 класс");

// Four tabs: Theory and Rules are grouped into one ("read together while
// teaching the lesson"), Tasks/Test/Homework stay on their own tab each
// (only one is relevant at a time, e.g. during the check or when assigning).
const TAB_GROUPS: { id: string; label: string; keys: MethodNoteTabKey[] }[] = [
  { id: "theory_rules", label: "Теория и правила", keys: ["theory", "rules"] },
  { id: "tasks_test", label: "Задания и тест", keys: ["tasks", "test"] },
  { id: "homework", label: "Д/З", keys: ["homework"] },
];
const TAB_LABELS: Record<MethodNoteTabKey, string> = {
  theory: "Теория",
  rules: "Правила",
  tasks: "Задания",
  test: "Тест",
  homework: "Д/З",
};
const TAB_PLACEHOLDERS: Record<MethodNoteTabKey, string> = {
  theory: "Как вы вводите тему, в каком порядке — понятия, приёмы, аналогии...",
  rules: "Формулировки правил, формулы. Сюда же удобно прикреплять фото страниц учебника.",
  tasks: "Задания для отработки темы на занятии.",
  test: "Проверочная работа/тест по теме.",
  homework: "Что обычно задаёте на дом по этой теме.",
};

const EMPTY_TABS: MethodNoteTabs = { theory: "", rules: "", tasks: "", test: "", homework: "" };

function getTabs(note: MethodNote | null): MethodNoteTabs {
  if (!note) return EMPTY_TABS;
  if (note.tabs) return note.tabs;
  return { ...EMPTY_TABS, theory: note.content || "" };
}

const emptyNote = (): MethodNote => ({
  id: uid(),
  topic: "",
  grade: "6 класс",
  subject: "Математика",
  tabs: { ...EMPTY_TABS },
  updatedAt: Date.now(),
});

interface Props {
  notes: MethodNote[];
  saveNotes: (n: Updater<MethodNote[]>) => void;
  tasks: Task[];
  lessons: Lesson[];
  students: Student[];
  onOpenLesson: (studentId: string, lessonId: string) => void;
  showToast: (t: string) => void;
  activeId: string | null;
  setActiveId: (id: string | null) => void;
}

export function NotesView({ notes, saveNotes, tasks, lessons, students, onOpenLesson, showToast, activeId, setActiveId }: Props) {
  const [creating, setCreating] = useState(false);
  const [newTopic, setNewTopic] = useState("");
  const active = notes.find((n) => n.id === activeId) || null;

  const [draftTabs, setDraftTabs] = useState<MethodNoteTabs>(getTabs(active));
  const [activeGroup, setActiveGroup] = useState(TAB_GROUPS[0].id);
  const [editingTopic, setEditingTopic] = useState(false);
  const [topicDraft, setTopicDraft] = useState("");

  useEffect(() => {
    setDraftTabs(getTabs(active));
    setActiveGroup(TAB_GROUPS[0].id);
    setEditingTopic(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const [gradeFilter, setGradeFilter] = useState("Все классы");
  const [subjectFilter, setSubjectFilter] = useState("Все предметы");
  const [query, setQuery] = useState("");

  const filteredNotes = useMemo(() => {
    return notes.filter((n) => {
      if (gradeFilter !== "Все классы" && n.grade !== gradeFilter) return false;
      if (subjectFilter !== "Все предметы" && displaySubject(n.subject) !== subjectFilter) return false;
      if (query.trim() && !n.topic.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
  }, [notes, gradeFilter, subjectFilter, query]);

  const coverage = useMemo(() => {
    let complete = 0;
    const missing: MethodNote[] = [];
    for (const note of filteredNotes) {
      const tabs = getTabs(note);
      if ((Object.keys(EMPTY_TABS) as MethodNoteTabKey[]).every((key) => tabs[key]?.trim())) complete++;
      if (!STARTER_CONTENT[`${note.grade}|${displaySubject(note.subject)}|${note.topic}`]) missing.push(note);
    }
    return { complete, missing };
  }, [filteredNotes]);

  const relatedCount = active ? tasks.filter((t) => t.topic === active.topic).length : 0;
  const topicLessons = active
    ? lessons.filter((l) => l.noteId === active.id).sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time))
    : [];

  const [newGrade, setNewGrade] = useState("6 класс");
  const [newSubject, setNewSubject] = useState("Математика");

  const handleCreate = () => {
    if (!newTopic.trim()) return;
    const note = { ...emptyNote(), topic: newTopic.trim(), grade: newGrade, subject: newSubject };
    saveNotes((notes) => [...notes, note]);
    setActiveId(note.id);
    setNewTopic("");
    setCreating(false);
    showToast("Тема методики создана");
  };

  const handleSaveDraft = () => {
    if (!active) return;
    saveNotes((notes) => notes.map((n) => (n.id === activeId ? { ...n, tabs: draftTabs, updatedAt: Date.now() } : n)));
    showToast("Заметка сохранена");
  };

  const starterForActive = active ? STARTER_CONTENT[`${active.grade}|${displaySubject(active.subject)}|${active.topic}`] : undefined;

  const handleFillStarter = () => {
    if (!active || !starterForActive) return;
    const next: MethodNoteTabs = { ...draftTabs };
    (Object.keys(starterForActive) as MethodNoteTabKey[]).forEach((k) => {
      const value = starterForActive[k];
      if (value && !next[k]?.trim()) next[k] = value;
    });
    setDraftTabs(next);
    saveNotes((notes) => notes.map((n) => (n.id === activeId ? { ...n, tabs: next, updatedAt: Date.now() } : n)));
    showToast("Вкладки заполнены типовым текстом");
  };

  // Shared by the preview count below and the actual (retry-safe) write —
  // takes the base list as a parameter instead of closing over `notes` so a
  // stale-write retry (see Updater in lib/storage.ts) recomputes it against
  // fresh data rather than this render's possibly-outdated snapshot.
  const fillAllStarter = (base: MethodNote[]) => {
    const filteredIds = new Set(filteredNotes.map((n) => n.id));
    let filledCount = 0;
    const next = base.map((n) => {
      if (!filteredIds.has(n.id)) return n;
      const starter = STARTER_CONTENT[`${n.grade}|${displaySubject(n.subject)}|${n.topic}`];
      if (!starter) return n;
      const nextTabs: MethodNoteTabs = { ...getTabs(n) };
      let changed = false;
      (Object.keys(starter) as MethodNoteTabKey[]).forEach((k) => {
        const value = starter[k];
        if (value && !nextTabs[k]?.trim()) {
          nextTabs[k] = value;
          changed = true;
        }
      });
      if (!changed) return n;
      filledCount++;
      return { ...n, tabs: nextTabs, updatedAt: Date.now() };
    });
    return { next, filledCount };
  };

  const handleFillAllStarter = () => {
    const { next, filledCount } = fillAllStarter(notes);
    if (filledCount === 0) {
      showToast(coverage.complete === filteredNotes.length ? "Все поля тем уже заполнены" : "Для оставшихся пустых полей нет типового текста");
      return;
    }
    saveNotes((notes) => fillAllStarter(notes).next);
    if (active) setDraftTabs(getTabs(next.find((n) => n.id === active.id) || null));
    showToast(`Заполнено тем: ${filledCount}`);
  };

  const startEditTopic = () => {
    if (!active) return;
    setTopicDraft(active.topic);
    setEditingTopic(true);
  };

  const handleRenameTopic = () => {
    if (!active) return;
    const next = topicDraft.trim();
    setEditingTopic(false);
    if (!next || next === active.topic) return;
    saveNotes((notes) => notes.map((n) => (n.id === activeId ? { ...n, topic: next, updatedAt: Date.now() } : n)));
    showToast("Название темы обновлено");
  };

  // Every tab group (even a single-section one like Д/З) shares one file
  // zone across all its keys — everything is stored under the group's first
  // key; the rest are dropped so old per-section attachments from before a
  // group was merged (e.g. Rules, or Тест) don't linger as an invisible
  // duplicate the tutor can no longer see.
  const handleGroupAttachmentsChange = (group: { keys: MethodNoteTabKey[] }, next: Attachment[]) => {
    if (!active) return;
    const [primaryKey, ...dropKeys] = group.keys;
    // `next` is AttachmentsField's full replacement array for what this
    // render showed it (`active.attachments` at the time) — writing it
    // verbatim would silently wipe out any file that landed on this same
    // tab from elsewhere (another open tab, a direct DB fix) between that
    // snapshot and this save, since it isn't in `next` either way. Diffing
    // against what was shown gives the actual add/remove the tutor made;
    // reapplying just that delta against the server's current array here
    // (inside the retry-safe updater) is safe regardless of what else
    // changed concurrently.
    const shown = group.keys.flatMap((k) => active.attachments?.[k] || []);
    const shownIds = new Set(shown.map((a) => a.id));
    const nextIds = new Set(next.map((a) => a.id));
    const added = next.filter((a) => !shownIds.has(a.id));
    const removedIds = new Set(shown.filter((a) => !nextIds.has(a.id)).map((a) => a.id));
    saveNotes((notes) =>
      notes.map((n) => {
        if (n.id !== activeId) return n;
        const restAttachments = { ...(n.attachments || {}) };
        for (const key of dropKeys) delete restAttachments[key];
        const current = (restAttachments[primaryKey] || []).filter((a) => !removedIds.has(a.id));
        const currentIds = new Set(current.map((a) => a.id));
        const nextAttachments: MethodNoteAttachments = {
          ...restAttachments,
          [primaryKey]: [...current, ...added.filter((a) => !currentIds.has(a.id))],
        };
        return { ...n, attachments: nextAttachments, updatedAt: Date.now() };
      })
    );
  };

  const handleDelete = (id: string) => {
    const next = notes.filter((n) => n.id !== id);
    saveNotes((notes) => notes.filter((n) => n.id !== id));
    if (activeId === id) setActiveId(next[0]?.id ?? null);
  };

  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overPos, setOverPos] = useState<"before" | "after" | null>(null);

  const moveNote = (draggedId: string, targetId: string, after: boolean) => {
    if (draggedId === targetId) return;
    saveNotes((notes) => {
      const list = [...notes];
      const fromIndex = list.findIndex((n) => n.id === draggedId);
      const targetNote = list.find((n) => n.id === targetId);
      if (fromIndex === -1 || !targetNote || list[fromIndex].grade !== targetNote.grade) return notes;
      const [item] = list.splice(fromIndex, 1);
      let toIndex = list.findIndex((n) => n.id === targetId);
      toIndex = after ? toIndex + 1 : toIndex;
      list.splice(toIndex, 0, item);
      return list;
    });
  };

  const endDrag = () => {
    setDragId(null);
    setOverId(null);
    setOverPos(null);
  };

  return (
    <div>
      <PageHeader title="Методика" subtitle="Как вы объясняете темы: порядок подачи, приёмы, разбор типичных ошибок" />

      <Card className="p-3 mb-4">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <TextInput placeholder="Поиск по теме..." value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
          </div>
          <div className="w-40">
            <Select
              value={gradeFilter}
              onChange={(v) => {
                setGradeFilter(v);
                const opts = v === "Все классы" ? ALL_SUBJECTS : subjectsForGrade(v);
                if (subjectFilter !== "Все предметы" && !opts.includes(subjectFilter)) setSubjectFilter("Все предметы");
              }}
              options={["Все классы", ...NOTE_GRADES]}
            />
          </div>
          <div className="w-44">
            <Select
              value={subjectFilter}
              onChange={setSubjectFilter}
              options={["Все предметы", ...(gradeFilter === "Все классы" ? ALL_SUBJECTS : subjectsForGrade(gradeFilter))]}
            />
          </div>
          <GhostButton icon={Sparkles} onClick={handleFillAllStarter} disabled={filteredNotes.length === 0}>
            Заполнить всё типовым текстом
          </GhostButton>
        </div>
        <p className="mt-2 text-xs text-gray-500" role="status">
          Полностью заполнено тем: {coverage.complete} из {filteredNotes.length}
        </p>
        {coverage.missing.length > 0 && (
          <details className="mt-2 text-xs text-amber-700">
            <summary>Без типового текста: {coverage.missing.length}</summary>
            <ul className="mt-1 list-disc pl-4">
              {coverage.missing.map((note) => <li key={note.id}>{note.grade} · {displaySubject(note.subject)} · {note.topic}</li>)}
            </ul>
          </details>
        )}
      </Card>

      <div className="flex gap-4 flex-col md:flex-row">
        <div className="md:w-[260px] shrink-0">
          <PrimaryButton icon={Plus} full onClick={() => setCreating(true)}>
            Тема методики
          </PrimaryButton>
          {creating && (
            <Card className="mt-2 p-3 space-y-2">
              <TextInput
                autoFocus
                placeholder="Название темы"
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              />
              <div className="flex gap-1.5">
                <Select
                  value={newGrade}
                  onChange={(v) => {
                    const opts = subjectsForGrade(v);
                    setNewGrade(v);
                    if (!opts.includes(newSubject)) setNewSubject(opts[0]);
                  }}
                  options={NOTE_GRADES}
                />
                <Select value={newSubject} onChange={setNewSubject} options={subjectsForGrade(newGrade)} />
              </div>
              <div className="flex gap-2">
                <button onClick={handleCreate} className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-sm font-medium hover:bg-[#1D4ED8]">
                  <Check size={14} /> Создать
                </button>
                <button onClick={() => setCreating(false)} className="px-3 rounded-lg text-gray-400 hover:bg-gray-100">
                  <X size={16} />
                </button>
              </div>
            </Card>
          )}

          <div className="mt-2 space-y-1 max-h-[60vh] overflow-y-auto pr-1">
            {NOTE_GRADES.filter((g) => filteredNotes.some((n) => n.grade === g)).map((g) => (
              <div key={g}>
                <div className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold px-2 pt-3 pb-1">{g}</div>
                {filteredNotes
                  .filter((n) => n.grade === g)
                  .map((n) => (
                    <NoteRow
                      key={n.id}
                      note={n}
                      active={n.id === activeId}
                      dragging={dragId === n.id}
                      dropIndicator={overId === n.id ? overPos : null}
                      onClick={() => setActiveId(n.id)}
                      onDelete={() => handleDelete(n.id)}
                      onDragStart={() => setDragId(n.id)}
                      onDragEndRow={endDrag}
                      onDragOverRow={(pos) => {
                        setOverId(n.id);
                        setOverPos(pos);
                      }}
                      onDropRow={() => {
                        if (dragId) moveNote(dragId, n.id, overPos === "after");
                        endDrag();
                      }}
                    />
                  ))}
              </div>
            ))}
            {filteredNotes.filter((n) => !NOTE_GRADES.includes(n.grade)).map((n) => (
              <NoteRow
                key={n.id}
                note={n}
                active={n.id === activeId}
                dragging={dragId === n.id}
                dropIndicator={overId === n.id ? overPos : null}
                onClick={() => setActiveId(n.id)}
                onDelete={() => handleDelete(n.id)}
                onDragStart={() => setDragId(n.id)}
                onDragEndRow={endDrag}
                onDragOverRow={(pos) => {
                  setOverId(n.id);
                  setOverPos(pos);
                }}
                onDropRow={() => {
                  if (dragId) moveNote(dragId, n.id, overPos === "after");
                  endDrag();
                }}
              />
            ))}
            {filteredNotes.length === 0 && !creating && (
              <p className="text-xs text-gray-400 px-2 py-4">
                {notes.length === 0 ? "Нет тем. Начните с той, что объясняете чаще всего." : "Ничего не найдено по этим фильтрам."}
              </p>
            )}
          </div>
        </div>

        <div className="flex-1 min-w-0">
          {active ? (
            <Card className="p-5">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-y-1.5">
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  {editingTopic ? (
                    <TextInput
                      autoFocus
                      value={topicDraft}
                      onChange={(e) => setTopicDraft(e.target.value)}
                      onBlur={handleRenameTopic}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleRenameTopic();
                        if (e.key === "Escape") setEditingTopic(false);
                      }}
                      className="font-bold text-lg py-1"
                    />
                  ) : (
                    <h3
                      className="font-bold text-lg cursor-text hover:bg-gray-50 rounded px-1 -mx-1"
                      onClick={startEditTopic}
                      title="Нажмите, чтобы переименовать тему"
                    >
                      {active.topic}
                    </h3>
                  )}
                  {active.grade && <Pill tone="level">{active.grade}</Pill>}
                  <label className="flex items-center gap-2 text-xs text-gray-500">
                    Раздел
                    <Select
                      value={displaySubject(active.subject)}
                      options={Array.from(new Set([displaySubject(active.subject), ...subjectsForGrade(active.grade)]))}
                      onChange={(subject) => {
                        saveNotes((notes) => notes.map((n) => n.id === active.id ? { ...n, subject, updatedAt: Date.now() } : n));
                        showToast("Раздел темы изменён");
                      }}
                      className="max-w-full"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  {relatedCount > 0 && <Pill tone="type">{relatedCount} задач в базе</Pill>}
                  {starterForActive && (
                    <button
                      onClick={handleFillStarter}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 transition"
                      title="Подставить типовой текст учебника в пустые вкладки"
                    >
                      <Sparkles size={13} /> Заполнить типовым текстом
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (window.confirm(`Удалить тему «${active.topic}»?`)) handleDelete(active.id);
                    }}
                    className="p-1.5 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-500 transition"
                    title="Удалить тему"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>

              <div className="flex gap-1 mb-4 border-b border-[#F0F1F4] overflow-x-auto">
                {TAB_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => setActiveGroup(g.id)}
                    className={`px-3.5 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition ${
                      activeGroup === g.id ? "border-[#2563EB] text-[#2563EB]" : "border-transparent text-gray-500 hover:text-gray-700"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {(() => {
                const group = TAB_GROUPS.find((g) => g.id === activeGroup) || TAB_GROUPS[0];
                const sharedFiles = group.keys.flatMap((k) => active.attachments?.[k] || []);
                return (
                  <>
                    {group.keys.map((tab, i) => (
                      <div key={tab} className={i > 0 ? "mt-5 pt-5 border-t border-[#F0F1F4]" : ""}>
                        {group.keys.length > 1 && <div className="text-sm font-semibold text-gray-700 mb-1.5">{TAB_LABELS[tab]}</div>}
                        <TextArea
                          className="min-h-[160px] text-sm"
                          placeholder={TAB_PLACEHOLDERS[tab]}
                          value={draftTabs[tab]}
                          onChange={(e) => setDraftTabs((t) => ({ ...t, [tab]: e.target.value }))}
                          onBlur={handleSaveDraft}
                        />
                      </div>
                    ))}

                    <div className="mt-5 pt-5 border-t border-[#F0F1F4]">
                      {sharedFiles.length > 0 && (
                        <div className="mb-3">
                          <LargeAttachmentList attachments={sharedFiles} />
                        </div>
                      )}
                      <AttachmentsField
                        attachments={sharedFiles}
                        onChange={(next) => handleGroupAttachmentsChange(group, next)}
                        label={`Файлы к разделу «${group.label}»`}
                      />
                    </div>

                    {group.id === "homework" && topicLessons.length > 0 && (
                      <div className="mt-5 pt-5 border-t border-[#F0F1F4]">
                        <div className="text-xs font-semibold text-gray-500 mb-2">Уроки, проведённые по этой теме ({topicLessons.length})</div>
                        <div className="space-y-1.5">
                          {topicLessons.map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => l.studentId && onOpenLesson(l.studentId, l.id)}
                              disabled={!l.studentId}
                              className="w-full flex items-center justify-between gap-2 text-xs bg-[#F7F8FA] hover:bg-gray-100 rounded-lg px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <span className="font-medium text-gray-700 truncate">{lessonLabel(l, students)}</span>
                              <span className="text-gray-400 shrink-0">{fmtDateRu(l.date)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="flex justify-end mt-4">
                <PrimaryButton icon={Check} onClick={handleSaveDraft}>
                  Сохранить
                </PrimaryButton>
              </div>
            </Card>
          ) : (
            <Card className="flex flex-col items-center justify-center text-center py-20 px-6">
              <div className="w-16 h-16 rounded-2xl bg-gray-100 flex items-center justify-center mb-4 text-gray-400">
                <Layers size={28} strokeWidth={1.6} />
              </div>
              <div className="text-gray-500 text-sm">Выберите тему слева или создайте новую.</div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function NoteRow({
  note,
  active,
  dragging,
  dropIndicator,
  onClick,
  onDelete,
  onDragStart,
  onDragEndRow,
  onDragOverRow,
  onDropRow,
}: {
  note: MethodNote;
  active: boolean;
  dragging: boolean;
  dropIndicator: "before" | "after" | null;
  onClick: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEndRow: () => void;
  onDragOverRow: (pos: "before" | "after") => void;
  onDropRow: () => void;
}) {
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEndRow}
      onDragOver={(e) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onDragOverRow(e.clientY - rect.top > rect.height / 2 ? "after" : "before");
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDropRow();
      }}
      onClick={onClick}
      className={`group flex items-center gap-1 px-1.5 py-2 rounded-lg cursor-pointer text-sm transition-colors border-t-2 border-b-2 ${
        active ? "bg-[#EEF2FF] text-[#2563EB] font-medium" : "text-gray-600 hover:bg-gray-50"
      } ${dragging ? "opacity-40" : ""} ${dropIndicator === "before" ? "border-t-[#2563EB]" : "border-t-transparent"} ${
        dropIndicator === "after" ? "border-b-[#2563EB]" : "border-b-transparent"
      }`}
    >
      <GripVertical size={12} className="text-gray-300 shrink-0 cursor-grab" />
      <span className="truncate flex-1" title={note.topic}>
        {note.topic}
      </span>
      <Trash2
        size={13}
        className="text-gray-300 hover:text-red-500 shrink-0 ml-1"
        onClick={(e) => {
          e.stopPropagation();
          if (window.confirm(`Удалить тему «${note.topic}»?`)) onDelete();
        }}
      />
    </div>
  );
}
