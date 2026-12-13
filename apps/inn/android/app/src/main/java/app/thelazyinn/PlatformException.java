package app.thelazyinn;

/** An error the page receives with its code, as `PlatformError` in `@thelazyinn/platform`. */
public class PlatformException extends Exception {
    private static final long serialVersionUID = 1L;

    public final String code;

    public PlatformException(String code, String message) {
        super(message);
        this.code = code;
    }

    public PlatformException(String code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
    }
}
