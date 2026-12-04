import { whenOwner } from "../gate.mjs";

const LAB = "IT-LAB-008";
const DIFFICULTY = "FOUNDATION";
const $ = (name) => document.querySelector("[data-" + name + "]");
const labels = {
  OBSERVE: "1 · Inspect the workstation",
  HYPOTHESIZE: "2 · Identify the likely cause",
  FIX: "3 · Make the smallest repair",
  VERIFY: "4 · Check that the link is back",
  COMPLETE: "5 · Close the ticket",
};
const feedback = (message) => { $("feedback").textContent = message; };
const button = (text, press) => {
  const el = document.createElement("button");
  el.className = "btn";
  el.type = "button";
  el.textContent = text;
  el.addEventListener("click", press);
  return el;
};

async function boot() {
  await whenOwner();
  const root = new URL("/equity-uprise-preview", location.origin).href;
  const { loadViewerLabDatasets, createViewerLabController } = await import(
    root + "/lab-runtime/equity-uprise-viewer-lab-integration.mjs?v=__STAMP__"
  );
  const datasets = await loadViewerLabDatasets(root, "__STAMP__");
  const ticket = createViewerLabController({ lab: LAB, difficulty: DIFFICULTY, datasets });
  let receipt = null;

  function render(view) {
    if (view.execution_target !== "SANDBOX" || view.live_control_allowed !== false) throw Error("This practice is sandbox-only.");
    const lesson = view.learner_experience;
    $("report").textContent = lesson.issue_report;
    $("known").replaceChildren(...lesson.known.map((fact) => {
      const item = document.createElement("li");
      item.textContent = fact;
      return item;
    }));
    $("stage").textContent = labels[lesson.diagnostic_stage] || "Practice";
    const choices = [];
    if (!receipt) for (const action of lesson.available_actions) {
      for (const choice of action.decision_choices.length ? action.decision_choices : [{ label: action.label, input: {} }]) {
        choices.push(button(choice.label, () => {
          try {
            const { result, view: next } = ticket.execute(action.action_id, choice.input);
            render(next);
            feedback(result.status === "success" ? ({
              inspect: "Observation recorded. Use it to pick the cause.",
              decision: "That diagnosis fits the evidence.",
              mitigate: "Simulated repair applied. Verify before closing.",
              validate: "Verification passed. Close the ticket to see your result.",
            }[action.action_type] || "Action recorded.") : "Not yet. Check the observations and try the next step.");
          } catch (error) { feedback(error.message); }
        }));
      }
    }
    $("actions").replaceChildren(...choices);
    const left = view.learner?.hint_policy;
    $("hint").disabled = !!receipt || left?.budget === 0;
    $("submit").disabled = !!receipt || lesson.diagnostic_stage !== "COMPLETE";
    $("export").hidden = !receipt;
    $("restart").disabled = false;
  }

  $("hint").onclick = () => {
    try {
      const { hint, view } = ticket.requestHint("supported");
      render(view);
      feedback(hint?.text || hint?.message || ({
        OBSERVE: "Start with the one workstation that reported the issue.",
        HYPOTHESIZE: "The issue is local to one workstation. Compare its link state to the reported scope.",
        FIX: "Change only the item you identified in the diagnosis.",
        VERIFY: "Check whether the link came back after the repair.",
      }[view.learner_experience.diagnostic_stage] || "Review the evidence you collected."));
    } catch (error) { feedback(error.message); }
  };
  $("submit").onclick = () => {
    try {
      const { view } = ticket.complete();
      const a = view.assessment;
      receipt = { schema: "equity-uprise-local-practice/1", lab: LAB, difficulty: DIFFICULTY,
        scope: "sandbox-only-local-unsubmitted", phase: a.phase, actions: a.actions, hints: a.hints_used };
      render(view);
      feedback("Ticket closed. " + a.actions.success + " successful steps, " + a.actions.mistakes + " mistakes, " + a.hints_used + " hints. Nothing was submitted.");
    } catch (error) { feedback(error.message); }
  };
  $("export").onclick = () => {
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "equity-uprise-f1-practice-receipt.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  $("restart").onclick = () => {
    receipt = null;
    ticket.reset();
    render(ticket.start());
    feedback("Practice reset.");
  };
  render(ticket.start());
  feedback("Inspect the workstation before changing anything.");
}
void boot().catch((error) => {
  if ($("feedback")) feedback("Practice unavailable: " + error.message);
});
