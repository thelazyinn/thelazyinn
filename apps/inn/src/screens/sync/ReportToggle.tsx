import { useState } from "react";
import { isReporting, setReporting } from "../../lib/syncReport";
import { Toggle } from "../../ui/controls";

/** Whether sync sends its daily numbers. On until the person turns it off. */
export function ReportToggle() {
  const [isOn, setIsOn] = useState(() => isReporting());
  return (
    <Toggle
      label="Help improve sync"
      help="Once a day, sends the kind of storage, how many devices you have, a rough range of changes, the app version and the kind of device. No name, account, id or text."
      checked={isOn}
      onChange={(next) => {
        setReporting(next);
        setIsOn(isReporting());
      }}
    />
  );
}
