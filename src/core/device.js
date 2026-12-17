import { ref } from "vue";
// The phone layout:
// - any screen under 640px wide, and
// - a touch screen whose short side is under 500px, in either orientation (a phone turned sideways is still a phone).
// <html> gets the class "phone" (and "landscape" when it is wider than tall) so styles can follow the same rule.
const mq = matchMedia("(max-width: 640px), (pointer: coarse) and (hover: none) and (max-height: 500px), (pointer: coarse) and (hover: none) and (max-width: 500px)");
const land = matchMedia("(orientation: landscape)");
export const phone = ref(mq.matches);
export const landscape = ref(land.matches);
// The window's size, for things sized by hand.
export const vw = ref(innerWidth);
export const vh = ref(innerHeight);
function mark() {
  const h = document.documentElement;
  h.classList.toggle("phone", phone.value);
  h.classList.toggle("landscape", phone.value && landscape.value);
}
mq.addEventListener("change", (e) => { phone.value = e.matches; mark(); });
land.addEventListener("change", (e) => { landscape.value = e.matches; mark(); });
addEventListener("resize", () => { vw.value = innerWidth; vh.value = innerHeight; }, { passive: true });
mark();
