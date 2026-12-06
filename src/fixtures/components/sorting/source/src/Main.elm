module Main exposing (main)

{-| A sorting algorithm viewer: ten editable values drawn as bars, and controls
to play, pause and move one step at a time through bubble, insertion and
selection sort.
-}

import Array exposing (Array)
import Codehood.Component as Component
import Codehood.Html as H exposing (Html)
import Codehood.Html.Attributes as A
import Codehood.Html.Events as E
import Codehood.Svg as S exposing (Svg)
import Codehood.Svg.Attributes as SA
import Json.Decode as Decode
import Random
import Set
import Sorting exposing (Algorithm(..), Role(..), Snapshot)


type alias Model =
    { initial : List Int
    , algorithm : Algorithm
    , plan : Array Snapshot
    , position : Int
    , playing : Bool
    , speed : Int
    , elapsed : Float
    }


type Msg
    = EditValue Int String
    | Shuffle
    | Shuffled (List Float)
    | Restore
    | PickAlgorithm String
    | TogglePlay
    | StepForward
    | StepBack
    | Rewind
    | SetSpeed String
    | Tick Float


defaultValues : List Int
defaultValues =
    [ 7, 3, 9, 1, 8, 4, 10, 2, 6, 5 ]


maxValue : Int
maxValue =
    99


main : Component.Program Model Msg
main =
    Component.element
        { flags = Decode.succeed ()
        , init = \_ () -> ( start Bubble defaultValues 4, Cmd.none )
        , update = update
        , view = \_ -> view
        , subscriptions = subscriptions
        }


start : Algorithm -> List Int -> Int -> Model
start algorithm values speed =
    { initial = values
    , algorithm = algorithm
    , plan = Sorting.snapshots values (Sorting.steps algorithm values)
    , position = 0
    , playing = False
    , speed = speed
    , elapsed = 0
    }


lastPosition : Model -> Int
lastPosition model =
    Array.length model.plan - 1


subscriptions : Model -> Sub Msg
subscriptions model =
    if model.playing then
        Component.onAnimationFrameDelta Tick

    else
        Sub.none


update : Msg -> Model -> ( Model, Cmd Msg )
update msg model =
    case msg of
        EditValue index text ->
            case String.toInt (String.trim text) of
                Just n ->
                    let
                        value : Int
                        value =
                            clamp 1 maxValue n

                        values : List Int
                        values =
                            List.indexedMap
                                (\i old ->
                                    if i == index then
                                        value

                                    else
                                        old
                                )
                                model.initial
                    in
                    ( start model.algorithm values model.speed, Cmd.none )

                Nothing ->
                    ( model, Cmd.none )

        Shuffle ->
            ( model, Random.generate Shuffled (Random.list (List.length model.initial) (Random.float 0 1)) )

        Shuffled keys ->
            let
                values : List Int
                values =
                    List.map2 Tuple.pair keys model.initial
                        |> List.sortBy Tuple.first
                        |> List.map Tuple.second
            in
            ( start model.algorithm values model.speed, Cmd.none )

        Restore ->
            ( start model.algorithm defaultValues model.speed, Cmd.none )

        PickAlgorithm name ->
            ( start (Sorting.algorithmFromString name |> Maybe.withDefault model.algorithm) model.initial model.speed
            , Cmd.none
            )

        TogglePlay ->
            if model.playing then
                ( { model | playing = False }, Cmd.none )

            else if model.position >= lastPosition model then
                ( { model | position = 0, playing = True, elapsed = 0 }, Cmd.none )

            else
                ( { model | playing = True, elapsed = 0 }, Cmd.none )

        StepForward ->
            ( { model | position = min (lastPosition model) (model.position + 1), playing = False }, Cmd.none )

        StepBack ->
            ( { model | position = max 0 (model.position - 1), playing = False }, Cmd.none )

        Rewind ->
            ( { model | position = 0, playing = False, elapsed = 0 }, Cmd.none )

        SetSpeed text ->
            ( { model | speed = String.toInt text |> Maybe.map (clamp 1 30) |> Maybe.withDefault model.speed }
            , Cmd.none
            )

        Tick dt ->
            let
                interval : Float
                interval =
                    1000 / toFloat model.speed

                elapsed : Float
                elapsed =
                    model.elapsed + min dt 250

                due : Int
                due =
                    floor (elapsed / interval)

                position : Int
                position =
                    min (lastPosition model) (model.position + due)
            in
            if position >= lastPosition model then
                ( { model | position = position, playing = False, elapsed = 0 }, Cmd.none )

            else
                ( { model | position = position, elapsed = elapsed - toFloat due * interval }, Cmd.none )


view : Model -> Html Msg
view model =
    let
        snapshot : Snapshot
        snapshot =
            Array.get model.position model.plan
                |> Maybe.withDefault (Snapshot Array.empty Set.empty Nothing "" 0 0)
    in
    H.div [ A.class "sorting" ]
        [ viewChart snapshot
        , viewValues model
        , viewStatus model snapshot
        , viewControls model
        , viewLegend
        ]


barSlot : Float
barSlot =
    40


baseline : Float
baseline =
    200


viewChart : Snapshot -> Html Msg
viewChart snapshot =
    S.svg
        [ SA.viewBox "0 0 440 230", SA.class "chart" ]
        (S.title [] [ S.text "The array as bars" ]
            :: S.line [ SA.x1 "10", SA.y1 (String.fromFloat baseline), SA.x2 "430", SA.y2 (String.fromFloat baseline), SA.class "axis" ] []
            :: List.indexedMap (viewBar snapshot) (Array.toList snapshot.values)
        )


viewBar : Snapshot -> Int -> Int -> Svg Msg
viewBar snapshot index value =
    let
        height : Float
        height =
            toFloat value * 1.7

        left : Float
        left =
            25 + toFloat index * barSlot

        role : Role
        role =
            Sorting.roleAt snapshot index
    in
    S.g [ SA.class ("bar " ++ roleClass role) ]
        [ S.rect
            [ SA.x (String.fromFloat left)
            , SA.y (String.fromFloat (baseline - height))
            , SA.width "30"
            , SA.height (String.fromFloat height)
            , SA.rx "3"
            ]
            []
        , S.text_
            [ SA.x (String.fromFloat (left + 15))
            , SA.y (String.fromFloat (baseline - height - 5))
            , SA.textAnchor "middle"
            , SA.class "value"
            ]
            [ S.text (String.fromInt value) ]
        , S.text_
            [ SA.x (String.fromFloat (left + 15))
            , SA.y "219"
            , SA.textAnchor "middle"
            , SA.class "index"
            ]
            [ S.text (String.fromInt index) ]
        ]


roleClass : Role -> String
roleClass role =
    case role of
        Plain ->
            "plain"

        Compared ->
            "compared"

        Moved ->
            "moved"

        Done ->
            "done"


viewValues : Model -> Html Msg
viewValues model =
    H.div [ A.class "values" ]
        (List.indexedMap
            (\index value ->
                H.input
                    [ A.type_ A.NumberInput
                    , A.min 1
                    , A.max (toFloat maxValue)
                    , A.step 1
                    , A.value (String.fromInt value)
                    , A.ariaLabel ("value at position " ++ String.fromInt index)
                    , E.onInput (EditValue index)
                    ]
                    []
            )
            model.initial
        )


viewStatus : Model -> Snapshot -> Html Msg
viewStatus model snapshot =
    H.div [ A.class "status", A.role "status" ]
        [ H.p [ A.class "description" ] [ H.text snapshot.description ]
        , H.p [ A.class "counters" ]
            [ H.span [] [ H.text ("Step " ++ String.fromInt model.position ++ " / " ++ String.fromInt (lastPosition model)) ]
            , H.span [] [ H.text ("Comparisons: " ++ String.fromInt snapshot.comparisons) ]
            , H.span [] [ H.text ("Swaps: " ++ String.fromInt snapshot.swaps) ]
            ]
        ]


viewControls : Model -> Html Msg
viewControls model =
    let
        atStart : Bool
        atStart =
            model.position == 0

        atEnd : Bool
        atEnd =
            model.position >= lastPosition model
    in
    H.div [ A.class "controls" ]
        [ H.button [ E.onClick TogglePlay, A.class "play" ]
            [ H.text
                (if model.playing then
                    "Pause"

                 else if atEnd then
                    "Replay"

                 else
                    "Play"
                )
            ]
        , H.button [ E.onClick StepBack, A.disabled atStart ] [ H.text "Back" ]
        , H.button [ E.onClick StepForward, A.disabled atEnd ] [ H.text "Step" ]
        , H.button [ E.onClick Rewind, A.disabled atStart ] [ H.text "Restart" ]
        , H.label []
            [ H.text "Speed "
            , H.input
                [ A.type_ A.RangeInput
                , A.min 1
                , A.max 30
                , A.step 1
                , A.value (String.fromInt model.speed)
                , E.onInput SetSpeed
                ]
                []
            , H.text (" " ++ String.fromInt model.speed ++ " steps/s")
            ]
        , H.label []
            [ H.text "Algorithm "
            , H.select [ E.onInput PickAlgorithm ]
                (List.map
                    (\algorithm ->
                        H.option
                            [ A.value (Sorting.algorithmName algorithm), A.selected (algorithm == model.algorithm) ]
                            [ H.text (Sorting.algorithmName algorithm) ]
                    )
                    Sorting.allAlgorithms
                )
            ]
        , H.button [ E.onClick Shuffle ] [ H.text "Shuffle" ]
        , H.button [ E.onClick Restore ] [ H.text "Reset values" ]
        ]


viewLegend : Html Msg
viewLegend =
    H.ul [ A.class "legend" ]
        [ legendItem "plain" "untouched"
        , legendItem "compared" "compared"
        , legendItem "moved" "swapped or written"
        , legendItem "done" "sorted"
        ]


legendItem : String -> String -> Html Msg
legendItem role label =
    H.li []
        [ H.span [ A.class ("swatch " ++ role) ] []
        , H.text label
        ]
