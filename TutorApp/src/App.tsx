import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { lazyWithReload, loadWithReload } from "./lib/lazyWithReload";
import {
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Layers,
  LogOut,
  MessageCircle,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { setPersistErrorHandler, StaleWriteError, useStore } from "./lib/storage";
import { isLessonPast, paymentStateOf } from "./lib/utils";
import { reportPersistError, Sentry } from "./lib/sentry";
import type { Group, Homework, Lesson, MessagesByStudent, MethodNote, MonthlyReport, Student, Task, ViewId } from "./lib/types";

// Each view (and the methodology template library that NotesView pulls in)
// is loaded only once the tutor actually opens that section, instead of all
// of them — plus their combined static content — shipping in the initial
// bundle every visitor downloads up front.
const StudentsView = lazyWithReload(() => import("./views/StudentsView").then((m) => ({ default: m.StudentsView })));
const StudentDetailPage = lazyWithReload(() => import("./views/StudentDetailView").then((m) => ({ default: m.StudentDetailPage })));
const GroupsView = lazyWithReload(() => import("./views/GroupsView").then((m) => ({ default: m.GroupsView })));
const ScheduleView = lazyWithReload(() => import("./views/ScheduleView").then((m) => ({ default: m.ScheduleView })));
const MessagesView = lazyWithReload(() => import("./views/MessagesView").then((m) => ({ default: m.MessagesView })));
const HomeworkView = lazyWithReload(() => import("./views/HomeworkView").then((m) => ({ default: m.HomeworkView })));
const NotesView = lazyWithReload(() => import("./views/NotesView").then((m) => ({ default: m.NotesView })));
const StatsView = lazyWithReload(() => import("./views/StatsView").then((m) => ({ default: m.StatsView })));

const NAV_ITEMS: { id: ViewId; label: string; icon: LucideIcon; disabled?: boolean }[] = [
  { id: "students", label: "Мои ученики", icon: Users },
  { id: "schedule", label: "Расписание", icon: Calendar },
  { id: "messages", label: "Сообщения", icon: MessageCircle },
  { id: "homework", label: "Проверка ДЗ", icon: BookOpen },
  { id: "notes", label: "Методика", icon: Layers },
  { id: "stats", label: "Статистика", icon: TrendingUp },
];

interface AppProps {
  userEmail?: string;
  onSignOut?: () => void;
}

export default function App({ userEmail, onSignOut }: AppProps) {
  const [view, setView] = useState<ViewId>("students");
  const [studentsTab, setStudentsTab] = useState<"students" | "groups">("students");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [students, setStudents, studentsLoaded] = useStore<Student[]>("students", []);
  const [groups, setGroups] = useStore<Group[]>("groups", []);
  const [lessons, setLessons] = useStore<Lesson[]>("lessons", []);
  const [homework, setHomework] = useStore<Homework[]>("homework", []);
  const [messages, setMessages] = useStore<MessagesByStudent>("messages", {});
  const [tasks, saveTasks, tasksLoaded] = useStore<Task[]>("tasks", []);
  const [monthlyReports, saveMonthlyReports] = useStore<MonthlyReport[]>("monthly-reports", []);
  const [notes, saveNotes, notesLoaded] = useStore<MethodNote[]>("methodology-notes", []);
  const [seedFlags, saveSeedFlags, seedFlagsLoaded] = useStore<Record<string, boolean>>("seed-flags", {});

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 2200);
  }, []);

  // Without this, a save that Supabase rejects (offline, RLS, quota, or a
  // stale-write conflict — see StaleWriteError in lib/supabaseStorage.ts)
  // fails silently — the screen keeps the new value until the next reload
  // quietly reverts it. A stale-write conflict specifically means this tab's
  // copy of that data is out of date (changed elsewhere since this tab
  // loaded it), so the fix is a refresh rather than a retry.
  useEffect(() => {
    setPersistErrorHandler((key, err) => {
      reportPersistError(key, err);
      if (err instanceof StaleWriteError) {
        showToast("Данные изменились в другом месте — обновите страницу и повторите");
      } else {
        showToast("Не удалось сохранить — проверьте соединение и повторите");
      }
    });
    return () => setPersistErrorHandler(null);
  }, [showToast]);

  // A toast is a confirmation for whatever screen it appeared on — if the
  // tutor then navigates elsewhere (not as part of that same action, e.g.
  // clicking into a different section) before it's faded out, it shouldn't
  // still be sitting there a couple screens later, overlapping content it
  // has nothing to do with. Actions that show a toast *and* navigate as one
  // step (e.g. excluding a student) keep using setView directly instead, so
  // their own confirmation isn't wiped out by this.
  const clearToast = useCallback(() => setToast(null), []);

  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [initialLessonId, setInitialLessonId] = useState<string | null>(null);

  const openNote = useCallback((id: string) => {
    setActiveNoteId(id);
    setToast(null);
    setView("notes");
  }, []);

  const openLesson = useCallback((studentId: string, lessonId: string) => {
    setSelectedStudentId(studentId);
    setInitialLessonId(lessonId);
    setToast(null);
    setView("student-detail");
  }, []);

  // Seed the task bank & methodology library once, on first run. Loaded on
  // demand rather than imported at the top of the file — this content is
  // sizeable and, past that first run, never needed again.
  //
  // Waiting on tasksLoaded/notesLoaded (not just seedFlagsLoaded) matters:
  // saveTasks/saveNotes below spread the *current* tasks/notes state, and
  // until each has finished its own initial fetch that state is still its
  // empty default — appending the seed batch to it then would overwrite
  // whatever's actually on the server with just the seed content.
  useEffect(() => {
    if (!seedFlagsLoaded || !tasksLoaded || !notesLoaded) return;
    if (seedFlags.contentV1) return;
    loadWithReload(
      () => import("./data/seedContent"),
      (module) => Boolean(module && Array.isArray(module.SEED_TASKS_DATA) && Array.isArray(module.SEED_NOTES_DATA)),
      "Seed content is missing required exports",
    ).then(({ SEED_TASKS_DATA, SEED_NOTES_DATA }) => {
      // Two tabs/devices open at once can both pass the `contentV1` check
      // above before either has written it back — this happened in
      // production and appended the whole starter set twice (with fresh
      // random ids each time, so plain id-dedup wouldn't have caught it).
      // Keying on content instead means a second, concurrent run is a
      // no-op regardless of timing. saveSeedFlags also switched to the
      // functional form so a stale-write retry doesn't leave the flag
      // unset and invite a third run later.
      saveTasks((tasks) => {
        const existing = new Set(tasks.map((t) => `${t.grade}|${t.subject}|${t.topic}|${t.subtopic}|${t.text}`));
        const toAdd = SEED_TASKS_DATA.filter((t) => !existing.has(`${t.grade}|${t.subject}|${t.topic}|${t.subtopic}|${t.text}`));
        return toAdd.length ? [...tasks, ...toAdd] : tasks;
      });
      saveNotes((notes) => {
        const existing = new Set(notes.map((n) => `${n.grade}|${n.subject}|${n.topic}`));
        const toAdd = SEED_NOTES_DATA.filter((n) => !existing.has(`${n.grade}|${n.subject}|${n.topic}`));
        return toAdd.length ? [...notes, ...toAdd] : notes;
      });
      saveSeedFlags((flags) => ({ ...flags, contentV1: true }));
    }).catch((error) => {
      Sentry.captureException(error, { tags: { source: "seed-content" } });
      showToast("Не удалось загрузить начальные материалы — обновите страницу и повторите");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedFlagsLoaded, tasksLoaded, notesLoaded]);

  const pendingHw = homework.filter((h) => h.status === "submitted").length;
  // paymentStateOf (not the raw paymentStatus flag) so a free lesson —
  // always "paid" since there's nothing to pay — doesn't get counted here
  // as still awaiting payment.
  const dueUnpaid = lessons.filter((l) => l.status !== "cancelled" && paymentStateOf(l) !== "paid" && isLessonPast(l)).length;

  function handleBellClick() {
    const total = pendingHw + dueUnpaid;
    showToast(total === 0 ? "Новых уведомлений нет" : `Непроверенных ДЗ: ${pendingHw}, ожидают оплаты: ${dueUnpaid}`);
  }

  return (
    <div style={{ fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }} className="min-h-screen bg-[#F7F8FA] text-[#111827]">
      <header className="sticky top-0 z-30 bg-white border-b border-[#E7E9EE]">
        <div className="flex items-center justify-between px-4 sm:px-6 h-16">
          <div className="flex items-center gap-3">
            <button className="lg:hidden p-2 -ml-2 rounded-lg hover:bg-gray-100" onClick={() => setSidebarOpen((s) => !s)} aria-label="Меню">
              <div className="w-5 flex flex-col gap-1">
                <span className="h-0.5 bg-gray-700 rounded" />
                <span className="h-0.5 bg-gray-700 rounded" />
                <span className="h-0.5 bg-gray-700 rounded" />
              </div>
            </button>
            <div className="text-2xl font-extrabold tracking-tight">
              <span className="text-[#2563EB]">Tutor</span>
              <span className="text-[#111827]">Space</span>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {userEmail && <span className="hidden sm:inline text-sm text-gray-500 truncate max-w-[180px]">{userEmail}</span>}
            <button onClick={handleBellClick} className="relative p-2.5 rounded-full hover:bg-gray-100 text-gray-500 transition">
              <Bell size={20} strokeWidth={1.8} />
              {pendingHw + dueUnpaid > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500" />}
            </button>
          </div>
        </div>
      </header>

      <div className="flex">
        <aside
          className={`
          fixed lg:sticky top-16 lg:top-16 left-0 z-20
          h-[calc(100vh-4rem)] w-64 shrink-0
          overflow-y-auto overscroll-contain
          bg-white lg:bg-transparent border-r border-[#E7E9EE] lg:border-r-0
          flex flex-col justify-between px-3 py-5
          transition-transform duration-200
          ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
        `}
        >
          <nav className="space-y-0.5">
            {NAV_ITEMS.map((item) => (
              <NavButton
                key={item.id}
                item={item}
                active={view === item.id || (view === "student-detail" && item.id === "students")}
                onClick={() => {
                  if (item.disabled) return;
                  clearToast();
                  setView(item.id);
                  setSidebarOpen(false);
                }}
              />
            ))}
          </nav>
          <nav className="pt-4 border-t border-[#E7E9EE] mt-4">
            <button
              onClick={() => (onSignOut ? onSignOut() : showToast("Вы вышли из аккаунта"))}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[#DC2626] hover:bg-red-50 transition text-[15px] font-medium"
            >
              <LogOut size={19} strokeWidth={2} />
              Выход
            </button>
          </nav>
        </aside>

        {sidebarOpen && <div className="fixed inset-0 bg-black/30 z-10 lg:hidden" onClick={() => setSidebarOpen(false)} />}

        <main className="flex-1 min-w-0 px-4 sm:px-6 py-6 max-w-[1400px]">
          {!studentsLoaded ? (
            <div className="py-24 text-center text-gray-400">Загрузка данных...</div>
          ) : (
            <Suspense fallback={<div className="py-24 text-center text-gray-400">Загрузка...</div>}>
              {view === "students" && (
                <div>
                  <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-gray-100 mb-4">
                    <SegTab active={studentsTab === "students"} onClick={() => setStudentsTab("students")}>
                      Ученики
                    </SegTab>
                    <SegTab active={studentsTab === "groups"} onClick={() => setStudentsTab("groups")}>
                      Группы
                    </SegTab>
                  </div>
                  {studentsTab === "students" ? (
                    <StudentsView
                      students={students}
                      setStudents={setStudents}
                      groups={groups}
                      lessons={lessons}
                      setView={setView}
                      showToast={showToast}
                      clearToast={clearToast}
                      setSelectedStudentId={setSelectedStudentId}
                    />
                  ) : (
                    <GroupsView groups={groups} setGroups={setGroups} students={students} showToast={showToast} />
                  )}
                </div>
              )}
              {view === "student-detail" && (
                <StudentDetailPage
                  students={students}
                  setStudents={setStudents}
                  lessons={lessons}
                  setLessons={setLessons}
                  groups={groups}
                  homework={homework}
                  setHomework={setHomework}
                  messages={messages}
                  setMessages={setMessages}
                  notes={notes}
                  saveNotes={saveNotes}
                  monthlyReports={monthlyReports}
                  saveMonthlyReports={saveMonthlyReports}
                  selectedStudentId={selectedStudentId}
                  setView={setView}
                  showToast={showToast}
                  initialLessonId={initialLessonId}
                  onConsumeInitialLesson={() => setInitialLessonId(null)}
                />
              )}
              {view === "schedule" && (
                <ScheduleView
                  lessons={lessons}
                  setLessons={setLessons}
                  students={students}
                  setStudents={setStudents}
                  groups={groups}
                  homework={homework}
                  setHomework={setHomework}
                  messages={messages}
                  setMessages={setMessages}
                  notes={notes}
                  saveNotes={saveNotes}
                  showToast={showToast}
                />
              )}
              {view === "messages" && <MessagesView students={students} messages={messages} setMessages={setMessages} />}
              {view === "homework" && (
                <HomeworkView
                  homework={homework}
                  setHomework={setHomework}
                  students={students}
                  lessons={lessons}
                  notes={notes}
                  saveNotes={saveNotes}
                  onOpenNote={openNote}
                  showToast={showToast}
                />
              )}
              {view === "notes" && (
                <NotesView
                  notes={notes}
                  saveNotes={saveNotes}
                  tasks={tasks}
                  lessons={lessons}
                  students={students}
                  onOpenLesson={openLesson}
                  showToast={showToast}
                  activeId={activeNoteId}
                  setActiveId={setActiveNoteId}
                />
              )}
              {view === "stats" && <StatsView lessons={lessons} students={students} homework={homework} tasks={tasks} notes={notes} setView={setView} />}
            </Suspense>
          )}
        </main>
      </div>

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-[#111827] text-white text-sm px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2 animate-[fadeIn_0.15s_ease]">
          <CheckCircle2 size={16} className="text-emerald-400" />
          {toast}
        </div>
      )}
      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translate(-50%, 8px);} to { opacity:1; transform: translate(-50%,0);} }
      `}</style>
    </div>
  );
}

function SegTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${
        active ? "bg-white text-[#2563EB] shadow-sm" : "text-gray-500 hover:text-gray-700"
      }`}
    >
      {children}
    </button>
  );
}

function NavButton({
  item,
  active,
  onClick,
}: {
  item: { id: ViewId; label: string; icon: LucideIcon; disabled?: boolean };
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      onClick={onClick}
      disabled={item.disabled}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition text-[15px] font-medium
        ${item.disabled ? "text-gray-300 cursor-not-allowed" : active ? "bg-[#EEF2FF] text-[#2563EB]" : "text-[#4B5563] hover:bg-gray-50"}`}
    >
      <Icon size={19} strokeWidth={2} />
      {item.label}
      {item.disabled && <span className="ml-auto text-[10px] uppercase tracking-wide text-gray-300">Скоро</span>}
    </button>
  );
}
